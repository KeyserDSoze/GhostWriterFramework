import type { AutopilotState, AutopilotStatus, AutopilotTaskKind, EditorialRunStatus, PilotStageId } from "narrarium-engine";

/**
 * The progress dots: what the autopilot is doing, for three objects that have each their own real states: the PLAN (one dot per chapter), the SCRIPTING (a chapter
 * with the Scripts of its scenes) and the WRITING (a chapter with the prose of its scenes). Worked out from what the page already has: the saved state of the autopilot
 * (its plan, the review in progress, the revision, the campaign, the editorial runs and the selection of chapters it drives) and, where the device has the book, the rows
 * of the consolidation ledgers (Design, Scripting, Writing) with the scenes of each chapter. Pure, and light on purpose: the mini-player and the hub read it, so it has
 * no value import from the engine (which would pull its planner into the shell); the few rules it copies (the gate that waits for the author) are held by a test.
 */

export const DOTS_OBJECTS = ["plan", "scripting", "writing"] as const;
export type DotsObject = (typeof DOTS_OBJECTS)[number];

/**
 * What a state means, whichever object it belongs to, and what its shape and symbol say: nothing there yet (`todo`), something there that nobody approved (`ready`), being
 * worked now (`working`), to look at again (`review`), a decision of the author is waited for (`waiting`), approved or consolidated (`done`), something went wrong (`error`).
 */
export const DOT_MARKS = ["done", "working", "waiting", "review", "error", "ready", "todo"] as const;
export type DotMark = (typeof DOT_MARKS)[number];

/** How strong a mark is when two sources say two things of one dot: the stronger one wins (a failure over a run that goes on over a wait over a review…). */
const RANK: Record<DotMark, number> = { todo: 0, ready: 1, done: 2, review: 3, waiting: 4, working: 5, error: 6 };

/**
 * The states of each object, in the words the object has for them. The PLAN: `todo` (no entry yet), `drafted` (an entry that nobody approved), `working`, `review`,
 * `waiting-author`, `done`, `error`. The SCRIPTING: `no-script`, `script-ready` (a Script that is not consolidated), `working`, `review`, `waiting-author`, `consolidated`, `error`.
 * The WRITING: `not-written`, `written` (prose that is not approved), `working`, `review`, `waiting-author`, `approved`, `error`.
 */
export const PLAN_STATES = ["todo", "drafted", "working", "review", "waiting-author", "done", "error"] as const;
export const SCRIPTING_STATES = ["no-script", "script-ready", "working", "review", "waiting-author", "consolidated", "error"] as const;
export const WRITING_STATES = ["not-written", "written", "working", "review", "waiting-author", "approved", "error"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export type ScriptingState = (typeof SCRIPTING_STATES)[number];
export type WritingState = (typeof WRITING_STATES)[number];
export type DotState = PlanState | ScriptingState | WritingState;

export const OBJECT_STATES: Record<DotsObject, readonly DotState[]> = { plan: PLAN_STATES, scripting: SCRIPTING_STATES, writing: WRITING_STATES };

const STATE_OF_MARK: Record<DotsObject, Record<DotMark, DotState>> = {
  plan: { todo: "todo", ready: "drafted", working: "working", review: "review", waiting: "waiting-author", done: "done", error: "error" },
  scripting: { todo: "no-script", ready: "script-ready", working: "working", review: "review", waiting: "waiting-author", done: "consolidated", error: "error" },
  writing: { todo: "not-written", ready: "written", working: "working", review: "review", waiting: "waiting-author", done: "approved", error: "error" },
};

/** The mark a state of an object stands for. */
export function markOfState(object: DotsObject, state: DotState): DotMark {
  return (Object.entries(STATE_OF_MARK[object]).find(([, name]) => name === state)?.[0] as DotMark | undefined) ?? "todo";
}

/** The phase of a unit of a consolidation ledger, as the engine says it (`UnitPhase`). */
export type UnitPhaseLike = "todo" | "working" | "review" | "decision" | "consolidated" | "reopened";

/** One unit of a ledger: a chapter (no `scene`) or one of its scenes. `attention`: it is consolidated but changed or stale since, so it is to be looked at again. */
export interface UnitRow {
  chapter: number;
  scene?: number;
  phase: UnitPhaseLike;
  attention?: boolean;
}

export interface DotsUnits {
  design?: readonly UnitRow[];
  scripting?: readonly UnitRow[];
  writing?: readonly UnitRow[];
}

/** The step that runs now, as much of it as the dots need. */
export interface DotsLive {
  task?: AutopilotTaskKind;
  chapterNumber?: number;
  sceneNumber?: number;
}

export type DotsState = Pick<AutopilotState, "status" | "phase" | "plan" | "review" | "revision" | "campaign" | "editorial" | "planning">;

export interface DotsInput {
  state: DotsState | null;
  /** The status the summary says: it is newer than the saved state's. */
  status?: AutopilotStatus;
  live?: DotsLive | null;
  /** The ledgers, when the device has the book; without them the dots follow the state of the autopilot alone. */
  units?: DotsUnits | null;
  /** The chapters of the book (its Synopsis), for the ones the plan does not have yet. */
  chapters?: ReadonlyArray<{ number: number; title?: string }>;
}

export interface DotScene {
  number: number;
  state: DotState;
  mark: DotMark;
  requested: boolean;
  current: boolean;
}

export interface DotItem {
  number: number;
  title?: string;
  state: DotState;
  mark: DotMark;
  /** In what the autopilot is asked to do now (the chapters of the selection, the queue, the chapters to write, the ones to look at again); the others stay still. */
  requested: boolean;
  /** The one being worked now. */
  current: boolean;
  /** The scenes: the Scripting and the Writing have them, the plan has no scene detail. */
  scenes?: DotScene[];
}

export interface DotCounts {
  total: number;
  requested: number;
  /** The ones that stay still: those that are not requested, once something is. */
  untouched: number;
  /** How many chapters are in each mark: the requested ones when something is requested, else all of them. */
  byMark: Record<DotMark, number>;
}

export interface DotsView {
  object: DotsObject;
  items: DotItem[];
  /** Something is requested: the dots that are not stay quiet. Nothing requested draws them all as they are. */
  focus: boolean;
  /** The states are read from something: false when the object has no source here (the ledger of the Scripting is read from the working copy, which this device may not have). */
  known: boolean;
  counts: DotCounts;
}

export interface ProgressDots {
  objects: Record<DotsObject, DotsView>;
  /** The object the autopilot is on now (the tab that opens). */
  active: DotsObject;
}

const emptyMarks = (): Record<DotMark, number> => ({ done: 0, working: 0, waiting: 0, review: 0, error: 0, ready: 0, todo: 0 });
const stronger = (left: DotMark, right: DotMark | undefined): DotMark => (right && RANK[right] > RANK[left] ? right : left);

/** The rule of the engine's `pendingPlanningGate` (a test holds the two equal): a plan that is approved and a gate of the planning that waits for the author. */
function planningGateWaits(state: Pick<DotsState, "plan" | "planning">): boolean {
  if (state.plan?.approved !== true) return false;
  return state.planning?.gates["synopsis-consolidated"]?.status === "waiting-author" || state.planning?.gates["plan-approved"]?.status === "waiting-author";
}

function markOfPhase(row: UnitRow): DotMark {
  switch (row.phase) {
    case "consolidated":
      return row.attention ? "review" : "done";
    case "decision":
      return "waiting";
    case "review":
      return "working";
    case "reopened":
      return "review";
    case "working":
      return "ready";
    default:
      return "todo";
  }
}

/** How the run of an editorial phase ended, for a dot: a failure, a wait for the author, or nothing that the ledgers do not say better. */
export function runOutcomeMark(status: EditorialRunStatus): DotMark | null {
  switch (status) {
    case "failed":
    case "budget_exhausted":
    case "incomplete":
      return "error";
    case "needs_human":
    case "awaiting_human":
    case "completed_proposed":
      return "waiting";
    case "approved":
    case "applied":
    case "verified":
      return "done";
    default:
      return null;
  }
}

/** The object of a stage of the pilot: the design is the plan's dots, the Scripts and the prose have their own. */
const OBJECT_OF_STAGE: Record<PilotStageId, DotsObject> = { "design-create": "plan", "design-validate": "plan", "scripting-create": "scripting", "scripting-validate": "scripting", "writing-create": "writing", "writing-validate": "writing" };
const LEDGER_OF_PHASE = { design: "design", scripting: "scripting", writing: "writing" } as const;
/** The chapters of a batch of the plan, as the engine's `PLAN_BATCH_CHAPTERS` (a test holds the two equal). */
export const PLAN_BATCH = 20;
const PLAN_TASKS: ReadonlySet<AutopilotTaskKind> = new Set(["concept", "summarize-imported", "plan", "plan-reader", "plan-review", "replan"]);
const WRITING_TASKS: ReadonlySet<AutopilotTaskKind> = new Set(["write", "repair", "revise"]);

interface Focus {
  object: DotsObject;
  chapter?: number;
  scene?: number;
  running: boolean;
}

interface Context {
  input: DotsInput;
  state: DotsState | null;
  status: AutopilotStatus | undefined;
  planChapters: Map<number, NonNullable<DotsState["plan"]>["chapters"][number]>;
  focus: Focus;
  gate: boolean;
  planWaits: boolean;
  /** The marks that the runs that ended leave: by object, then chapter. */
  outcomes: Record<DotsObject, Map<number, DotMark>>;
  /** The chapters each object has a run for that did not end yet (the one in progress and the ones queued). */
  queued: Record<DotsObject, Set<number>>;
  /** The same for the runs of one scene: by object, then `chapter:scene`. */
  sceneOutcomes: Record<DotsObject, Map<string, DotMark>>;
  /** The chapters whose run is the one in progress. */
  current: { object: DotsObject; chapter: number; scene?: number } | null;
  /** What the author asked, by object: the chapters, or `null` when none is. */
  requested: Record<DotsObject, Set<number> | null>;
  rewrite: Set<string>;
  rewriteChapters: Set<number>;
  campaign: Map<number, string>;
}

function selectionOf(state: DotsState | null) {
  return state?.editorial?.selection;
}

/** The unit of the pilot a run belongs to (the run of its create or its validation, or the direct proposal of a Ghostwriter-alone chapter). */
function unitOfRun(selection: ReturnType<typeof selectionOf>, runId: string) {
  return selection?.units.find((unit) => unit.runIds?.includes(runId) || unit.direct?.runId === runId);
}

/** The object a kind of editorial run works on, from its preset: the Scripts, the prose (the resolutions of findings are prose too), else the plan. */
export function objectOfPreset(preset: string | undefined | null): DotsObject {
  if (preset && /script/.test(preset)) return "scripting";
  if (preset && (/writing/.test(preset) || preset === "finding-resolution")) return "writing";
  return "plan";
}

/** One run of the editorial queue, placed on a chapter (and a scene) from the structured fields the autopilot keeps. */
export interface QueueUnit {
  runId: string;
  object: DotsObject;
  chapter: number;
  /** The scene of the run, when its scope is a scene. */
  scene?: number;
  /** How it ended; absent for a run that is queued or in progress. */
  ended?: EditorialRunStatus;
  /** The run in progress. */
  current: boolean;
}

const sceneNumberOf = (scene: string | undefined): number | undefined => {
  const number = scene === undefined ? NaN : Number(scene);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};

/**
 * The runs of the editorial queue by chapter: the ones that ended (`done`), the one in progress and the ones queued, in that order. A run that the state does not place on a chapter
 * (the overview, a run of the whole book) is not here: it has no dot.
 */
export function queueUnits(editorial: AutopilotState["editorial"] | null | undefined): QueueUnit[] {
  if (!editorial) return [];
  const units: QueueUnit[] = [];
  for (const entry of editorial.done) {
    const selected = unitOfRun(editorial.selection, entry.runId);
    const chapter = entry.chapter ?? selected?.chapter;
    if (chapter === undefined) continue;
    const scene = sceneNumberOf(entry.scene);
    units.push({ runId: entry.runId, object: selected ? OBJECT_OF_STAGE[selected.stage] : objectOfPreset(entry.preset), chapter, ...(scene !== undefined ? { scene } : {}), ended: entry.status, current: false });
  }
  editorial.runs.forEach((runId, index) => {
    const queued = editorial.queue?.find((unit) => unit.runId === runId);
    const selected = unitOfRun(editorial.selection, runId);
    const chapter = queued?.chapter ?? selected?.chapter;
    if (chapter === undefined) return;
    const scene = sceneNumberOf(queued?.scene);
    units.push({ runId, object: selected ? OBJECT_OF_STAGE[selected.stage] : objectOfPreset(queued?.preset), chapter, ...(scene !== undefined ? { scene } : {}), current: index === 0 });
  });
  return units;
}

function currentRunOf(state: DotsState | null): { object: DotsObject; chapter: number; scene?: number } | null {
  const unit = queueUnits(state?.editorial).find((entry) => entry.current);
  return unit ? { object: unit.object, chapter: unit.chapter, ...(unit.scene !== undefined ? { scene: unit.scene } : {}) } : null;
}

/** The first chapter of an approved plan that is not done: the one a run that does not say which works on. */
function chapterInProgress(state: DotsState | null, gate: boolean): number | undefined {
  const plan = state?.plan;
  return plan?.approved && !gate ? plan.chapters.find((chapter) => chapter.status !== "done")?.number : undefined;
}

function objectOfPhase(state: DotsState | null): DotsObject {
  const selection = selectionOf(state);
  if (selection?.stage) return OBJECT_OF_STAGE[selection.stage];
  if (selection && selection.next.length) return OBJECT_OF_STAGE[selection.next[0]];
  const run = currentRunOf(state);
  if (run) return run.object;
  if (!state || state.editorial?.purpose === "overview") return "plan";
  return state.phase === "concept" || state.phase === "plan" ? "plan" : "writing";
}

function focusOf(input: DotsInput, status: AutopilotStatus | undefined, gate: boolean, current: Context["current"]): Focus {
  const state = input.state;
  const running = status === "running" || Boolean(input.live);
  const live = input.live;
  if (live?.task) {
    if (live.task === "editorial") {
      const object = selectionOf(state)?.stage ? OBJECT_OF_STAGE[selectionOf(state)!.stage!] : current?.object ?? objectOfPhase(state);
      return { object, chapter: current?.chapter ?? live.chapterNumber, ...(current?.scene !== undefined ? { scene: current.scene } : {}), running };
    }
    if (PLAN_TASKS.has(live.task)) return { object: "plan", chapter: live.chapterNumber, running };
    return { object: "writing", chapter: live.chapterNumber ?? chapterInProgress(state, gate), scene: live.sceneNumber, running };
  }
  const object = objectOfPhase(state);
  if (current) return { object: current.object, chapter: current.chapter, ...(current.scene !== undefined ? { scene: current.scene } : {}), running };
  return { object, chapter: object === "writing" ? chapterInProgress(state, gate) : undefined, running };
}

/** The chapters each object is asked for now: by the selection the author made, or by what the classic autopilot has left to do. */
function requestedChapters(ctx: Pick<Context, "state" | "status" | "gate" | "planWaits" | "rewriteChapters" | "campaign">): Context["requested"] {
  const { state, status } = ctx;
  const requested: Context["requested"] = { plan: null, scripting: null, writing: null };
  if (!state) return requested;
  const add = (object: DotsObject, numbers: Iterable<number>) => {
    const set = requested[object] ?? new Set<number>();
    for (const number of numbers) set.add(number);
    requested[object] = set;
  };
  const selection = selectionOf(state);
  if (selection) {
    for (const stage of selection.input.stages) {
      const held = new Set(selection.units.filter((unit) => unit.stage === stage && unit.status === "held" && unit.chapter !== undefined).map((unit) => unit.chapter as number));
      add(OBJECT_OF_STAGE[stage], selection.input.chapters.filter((number) => !held.has(number)));
    }
  }
  for (const unit of queueUnits(state.editorial)) add(unit.object, [unit.chapter]);
  const alive = status === "running" || status === "paused" || status === "waiting-author" || status === "error";
  const plan = state.plan;
  if (!selection && alive && plan) {
    if (state.phase === "concept" || state.phase === "plan" || !plan.approved || ctx.gate) add("plan", plan.chapters.map((chapter) => chapter.number));
    else if (state.phase === "write" || state.phase === "review" || state.phase === "final") add("writing", plan.chapters.filter((chapter) => chapter.status !== "done").map((chapter) => chapter.number));
  }
  for (const [number, campaignStatus] of ctx.campaign) if (campaignStatus === "waiting" || campaignStatus === "working" || campaignStatus === "done") add("writing", [number]);
  if (ctx.rewriteChapters.size) add("writing", ctx.rewriteChapters);
  if (state.review && state.phase !== "completed") add("writing", [state.review.chapterNumber]);
  return requested;
}

function indexRows(rows: readonly UnitRow[] | undefined): Map<number, { chapter?: UnitRow; scenes: Map<number, UnitRow> }> {
  const index = new Map<number, { chapter?: UnitRow; scenes: Map<number, UnitRow> }>();
  for (const row of rows ?? []) {
    let entry = index.get(row.chapter);
    if (!entry) index.set(row.chapter, (entry = { scenes: new Map() }));
    if (row.scene === undefined) entry.chapter = row;
    else entry.scenes.set(row.scene, row);
  }
  return index;
}

function buildContext(input: DotsInput): Context {
  const state = input.state;
  const status = input.status ?? state?.status;
  const gate = Boolean(state && planningGateWaits(state));
  const plan = state?.plan ?? null;
  const planWaits = Boolean(plan?.chapters.length && (gate || (status === "waiting-author" && !plan.approved)));
  const current = status === "running" || input.live ? currentRunOf(state) : null;
  const outcomes: Context["outcomes"] = { plan: new Map(), scripting: new Map(), writing: new Map() };
  const sceneOutcomes: Context["sceneOutcomes"] = { plan: new Map(), scripting: new Map(), writing: new Map() };
  const selection = selectionOf(state);
  const editorial = state?.editorial;
  const selected = new Set((selection?.units ?? []).flatMap((unit) => [...(unit.runIds ?? []), ...(unit.direct ? [unit.direct.runId] : [])]));
  const queued: Context["queued"] = { plan: new Set(), scripting: new Set(), writing: new Set() };
  for (const unit of queueUnits(editorial)) {
    if (!unit.ended) queued[unit.object].add(unit.chapter);
    const mark = unit.ended ? runOutcomeMark(unit.ended) : null;
    if (!mark) continue;
    // A run of a selection that was approved is already in the ledger of its object, which says it better; the runs of a queue have no other word, so «approved» is «done in this run».
    if (mark === "done" && selected.has(unit.runId) && input.units?.[LEDGER_OF_PHASE[unit.object === "plan" ? "design" : unit.object]]) continue;
    if (unit.scene !== undefined) sceneOutcomes[unit.object].set(`${unit.chapter}:${unit.scene}`, stronger(sceneOutcomes[unit.object].get(`${unit.chapter}:${unit.scene}`) ?? "todo", mark));
    else outcomes[unit.object].set(unit.chapter, stronger(outcomes[unit.object].get(unit.chapter) ?? "todo", mark));
  }
  const pending = state?.revision?.targets ? state.revision.targets.slice(Math.max(0, state.revision.cursor ?? 0)) : [];
  const rewrite = new Set(pending.map((target) => `${target.chapterNumber}:${target.sceneNumber}`));
  const rewriteChapters = new Set(pending.map((target) => target.chapterNumber));
  const campaign = new Map((state?.campaign?.chapters ?? []).filter((chapter) => chapter.mode === "follow").map((chapter) => [chapter.number, chapter.status] as [number, string]));
  const base = { state, status, gate, planWaits, rewriteChapters, campaign };
  return {
    input,
    state,
    status,
    planChapters: new Map((plan?.chapters ?? []).map((chapter) => [chapter.number, chapter])),
    focus: focusOf(input, status, gate, current),
    gate,
    planWaits,
    outcomes,
    sceneOutcomes,
    queued,
    current,
    requested: requestedChapters(base),
    rewrite,
    rewriteChapters,
    campaign,
  };
}

/** What the failure of the run says of one dot: the run is in error and the step that failed is on this chapter of this object. */
function failedHere(ctx: Context, object: DotsObject, chapter: number): boolean {
  return ctx.status === "error" && ctx.focus.object === object && ctx.focus.chapter === chapter;
}

function workingHere(ctx: Context, object: DotsObject, chapter: number): boolean {
  return ctx.focus.running && ctx.focus.object === object && ctx.focus.chapter === chapter;
}

function planMark(ctx: Context, number: number, row: UnitRow | undefined): DotMark {
  const inPlan = ctx.planChapters.get(number);
  // A chapter the queue still has to work on is not done yet, whatever the approval of the plan as a whole says.
  const queued = ctx.queued.plan.has(number);
  let mark: DotMark = row ? markOfPhase(row) : inPlan ? (ctx.state?.plan?.approved && !queued ? "done" : "ready") : "todo";
  if (inPlan && ctx.planWaits) mark = stronger(mark, "waiting");
  const task = ctx.input.live?.task;
  if (inPlan && ctx.focus.running && task && (task === "plan" || task === "replan" || task === "plan-review" || task === "plan-reader")) {
    const batches = ctx.state?.plan?.revisionBatches;
    const inBatch = task !== "replan" || !batches?.length || batches.some((first) => number >= first && number < first + PLAN_BATCH);
    if (inBatch) mark = "working";
  }
  mark = stronger(mark, ctx.outcomes.plan.get(number));
  if (workingHere(ctx, "plan", number)) mark = "working";
  if (failedHere(ctx, "plan", number)) mark = "error";
  return mark;
}

/** The mark of a scene of the Writing from the plan of the autopilot: the way the map of the chapters reads it (`sceneStateOf`). */
function planSceneMark(ctx: Context, chapter: { number: number; status: string }, scene: { number: number; status: string }): DotMark {
  const review = ctx.state?.review;
  if (ctx.rewrite.has(`${chapter.number}:${scene.number}`)) return "review";
  if (review?.chapterNumber === chapter.number && (review.repairQueue ?? []).includes(scene.number)) return "review";
  if (chapter.status === "done") return "done";
  if (scene.status === "planned") return "todo";
  return chapter.status === "review" ? "review" : "ready";
}

function writingChapterMark(ctx: Context, number: number, row: UnitRow | undefined): DotMark {
  const planned = ctx.planChapters.get(number);
  let mark: DotMark = "todo";
  if (planned) mark = planned.status === "done" ? "done" : planned.status === "review" ? "review" : planned.status === "writing" ? "ready" : "todo";
  if (row) mark = stronger(mark, markOfPhase(row));
  const campaign = ctx.campaign.get(number);
  if (campaign === "waiting" && mark === "done") mark = "review";
  if (ctx.rewriteChapters.has(number)) mark = stronger(mark, "review");
  if (ctx.state?.review?.chapterNumber === number && mark === "done") mark = "review";
  mark = stronger(mark, ctx.outcomes.writing.get(number));
  if (workingHere(ctx, "writing", number)) mark = "working";
  if (failedHere(ctx, "writing", number)) mark = "error";
  return mark;
}

function scriptingChapterMark(ctx: Context, number: number, row: UnitRow | undefined, scenes: readonly DotScene[]): DotMark {
  let mark: DotMark = row ? markOfPhase(row) : "todo";
  if (!row && scenes.length) {
    // A chapter whose Scripts have no record of their own is as far as its scenes: consolidated when all of them are, else as ready as the strongest of the unfinished ones.
    mark = scenes.every((scene) => scene.mark === "done") ? "done" : scenes.some((scene) => scene.mark !== "todo") ? "ready" : "todo";
  }
  mark = stronger(mark, ctx.outcomes.scripting.get(number));
  if (workingHere(ctx, "scripting", number)) mark = "working";
  if (failedHere(ctx, "scripting", number)) mark = "error";
  return mark;
}

function sceneNumbers(...lists: Array<Iterable<number> | undefined>): number[] {
  const all = new Set<number>();
  for (const list of lists) for (const number of list ?? []) all.add(number);
  return [...all].sort((left, right) => left - right);
}

/** The dots of the three objects, and the object the autopilot is on. */
export function progressDots(input: DotsInput): ProgressDots {
  const ctx = buildContext(input);
  const design = indexRows(input.units?.design);
  const scripting = indexRows(input.units?.scripting);
  const writing = indexRows(input.units?.writing);
  const titles = new Map<number, string>();
  for (const chapter of input.chapters ?? []) if (chapter.title) titles.set(chapter.number, chapter.title);
  for (const chapter of ctx.planChapters.values()) if (chapter.title) titles.set(chapter.number, chapter.title);
  const numbers = new Set<number>([...(input.chapters ?? []).map((chapter) => chapter.number), ...ctx.planChapters.keys(), ...design.keys(), ...scripting.keys(), ...writing.keys()]);
  const selection = selectionOf(ctx.state);
  for (const number of selection?.input.chapters ?? []) numbers.add(number);
  for (const unit of queueUnits(ctx.state?.editorial)) numbers.add(unit.chapter);
  const order = [...numbers].filter((number) => Number.isSafeInteger(number) && number > 0).sort((left, right) => left - right);
  const currentChapter = ctx.focus.running ? ctx.focus.chapter : undefined;

  const planItems: DotItem[] = [];
  const scriptingItems: DotItem[] = [];
  const writingItems: DotItem[] = [];
  const requested = (object: DotsObject, number: number) => Boolean(ctx.requested[object]?.has(number));
  const live = input.live ?? null;

  for (const number of order) {
    const title = titles.get(number);
    const head = title !== undefined ? { title } : {};

    const planRow = design.get(number)?.chapter;
    const plan = planMark(ctx, number, planRow);
    planItems.push({ number, ...head, state: STATE_OF_MARK.plan[plan], mark: plan, requested: requested("plan", number), current: plan === "working" && ctx.focus.object === "plan" && currentChapter === number });

    const scriptEntry = scripting.get(number);
    const planned = ctx.planChapters.get(number);
    const scriptScenes: DotScene[] = sceneNumbers(scriptEntry?.scenes.keys(), planned?.scenes.map((scene) => scene.number)).map((scene) => {
      const row = scriptEntry?.scenes.get(scene);
      let mark: DotMark = row ? markOfPhase(row) : "todo";
      mark = stronger(mark, ctx.sceneOutcomes.scripting.get(`${number}:${scene}`));
      if (ctx.focus.running && ctx.focus.object === "scripting" && ctx.focus.chapter === number && (live?.sceneNumber ?? ctx.focus.scene) === scene) mark = "working";
      return { number: scene, state: STATE_OF_MARK.scripting[mark], mark, requested: requested("scripting", number), current: mark === "working" && (live?.sceneNumber ?? ctx.focus.scene) === scene };
    });
    const script = scriptingChapterMark(ctx, number, scriptEntry?.chapter, scriptScenes);
    scriptingItems.push({ number, ...head, state: STATE_OF_MARK.scripting[script], mark: script, requested: requested("scripting", number), current: script === "working" && ctx.focus.object === "scripting" && currentChapter === number, scenes: scriptScenes });

    const writeEntry = writing.get(number);
    const writeScenes: DotScene[] = sceneNumbers(writeEntry?.scenes.keys(), planned?.scenes.map((scene) => scene.number)).map((scene) => {
      const row = writeEntry?.scenes.get(scene);
      const plannedScene = planned?.scenes.find((entry) => entry.number === scene);
      let mark: DotMark = row ? markOfPhase(row) : "todo";
      if (planned && plannedScene) mark = stronger(mark, planSceneMark(ctx, planned, plannedScene));
      else if (ctx.rewrite.has(`${number}:${scene}`)) mark = stronger(mark, "review");
      mark = stronger(mark, ctx.sceneOutcomes.writing.get(`${number}:${scene}`));
      const sceneWorking = ctx.focus.running && ctx.focus.object === "writing" && ctx.focus.chapter === number && ((live?.sceneNumber === scene && Boolean(live.task && (WRITING_TASKS.has(live.task) || live.task === "editorial"))) || (live?.sceneNumber === undefined && ctx.focus.scene === scene));
      if (sceneWorking) mark = "working";
      return { number: scene, state: STATE_OF_MARK.writing[mark], mark, requested: requested("writing", number), current: sceneWorking };
    });
    const write = writingChapterMark(ctx, number, writeEntry?.chapter);
    writingItems.push({ number, ...head, state: STATE_OF_MARK.writing[write], mark: write, requested: requested("writing", number), current: write === "working" && ctx.focus.object === "writing" && currentChapter === number, scenes: writeScenes });
  }

  const hasPlan = Boolean(ctx.state?.plan?.chapters.length);
  const known: Record<DotsObject, boolean> = {
    plan: hasPlan || Boolean(input.units?.design) || Boolean(selection),
    scripting: Boolean(input.units?.scripting),
    writing: hasPlan || Boolean(input.units?.writing),
  };
  const view = (object: DotsObject, items: DotItem[]): DotsView => ({ object, items, focus: items.some((item) => item.requested), known: known[object], counts: countsOf(items) });
  return {
    objects: { plan: view("plan", planItems), scripting: view("scripting", scriptingItems), writing: view("writing", writingItems) },
    active: ctx.focus.object,
  };
}

function countsOf(items: readonly DotItem[]): DotCounts {
  const requested = items.filter((item) => item.requested).length;
  const focus = requested > 0;
  const byMark = emptyMarks();
  for (const item of items) if (!focus || item.requested) byMark[item.mark] += 1;
  return { total: items.length, requested, untouched: focus ? items.length - requested : 0, byMark };
}

/** The scenes of an item counted by mark: for the words under a capsule. */
export function sceneMarks(item: Pick<DotItem, "scenes">): Record<DotMark, number> {
  const marks = emptyMarks();
  for (const scene of item.scenes ?? []) marks[scene.mark] += 1;
  return marks;
}

/** A dot is drawn quiet when something else is asked of the autopilot and this is not part of it, and it is not busy with anything. */
export function isQuiet(view: Pick<DotsView, "focus">, item: Pick<DotItem, "requested" | "mark">): boolean {
  return view.focus && !item.requested && item.mark !== "working" && item.mark !== "error" && item.mark !== "waiting";
}

/** Chapters per row of dots: groups of five, so that a long book stays compact and countable. */
export const DOT_GROUP = 5;
