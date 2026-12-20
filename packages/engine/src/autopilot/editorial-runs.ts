import { isBookConflictError, type BookFileChange } from "../book/store.js";
import { outlineChapterPath } from "../book/paths.js";
import { serializeOutlineChapter } from "../book/outline.js";
import { newUid } from "../refs/refs.js";
import { loadEditorialMaterial } from "../editorial/material.js";
import { planEditorialSteps } from "../editorial/planner.js";
import { executeEditorialPhase, phaseFailure, readEditorialRunFromStore, loadEditorialPayloads } from "../editorial/driver.js";
import { isEditorialRunId, runStatePath, serializeEditorialRun } from "../editorial/run-store.js";
import { editorialServicesFor } from "../editorial/services.js";
import { awaitingResearch } from "../editorial/research.js";
import { recordStep, stopRun } from "../editorial/state.js";
import { executeEditorialStep, stepSummary } from "../editorial/steps.js";
import { finalizeEditorialRun } from "../editorial/finalize.js";
import { normalizeExistingContentPolicy } from "./existing-content.js";
import { advanceEnvironmentSelection, environmentSelectionPending, normalizeEnvironmentSelection, type EnvironmentSelection } from "./environment-runs.js";
import { editorialDefaults } from "../editorial/defaults.js";
import { graphContextProvider } from "../editorial/providers.js";
import { EDITORIAL_FINAL_STATUSES, EDITORIAL_PHASES, type EditorialPhase, type EditorialRunState, type EditorialRunStatus } from "../editorial/types.js";
import { isItalian } from "../util/text.js";
import { choiceExtensionKey, markChoiceHandled } from "./author-choices.js";
import { applyChoiceEffect, editorialChoicesStep } from "./editorial-choices.js";
import type { TaskContext, TaskResult } from "./tasks.js";
import type { AutopilotBrief, AutopilotState } from "./types.js";
import type { EditorialRunRequest } from "../editorial/config.js";

/**
 * The editorial runs the autopilot drives (`AutopilotState.editorial`): the Autopilot decides what is worked on and when, the editorial engine
 * how the agents collaborate. Each step of the autopilot carries out one phase of the run in progress (the independent calls of the phase at
 * the same time) and commits its outcome with the state of the run and the autopilot's own, under the autopilot's lease, pause, budget and
 * retries. When the runs are over the autopilot stops (`editorialReady`) and the candidates wait for the author, unless the policy of a run
 * delegated the choice.
 */

export type AutopilotEditorialPurpose = "run" | "overview" | "campaign";

export interface AutopilotEditorial {
  /** The runs to drive, in order: the first is the one in progress. */
  runs: string[];
  /**
   * The runs that ended in this session, with how they ended. `scope` is how the run named what it worked on («Chapter 5: The harbour», the label of its scope) and `preset`
   * the kind of run: they let the author be told which loops are over. Absent in the records of an engine that did not keep them.
   */
  done: Array<{ runId: string; status: EditorialRunStatus; at: string; message?: string; scope?: string; preset?: string; chapter?: number; scene?: string }>;
  /** What each run of the queue made at the start is about (the units of `runs`), so that the queue is told by chapter without reading the runs. */
  queue?: AutopilotEditorialUnit[];
  /** The phase of the run in progress, as the last step began it: «round 3 of 3, the Director decides». */
  current?: AutopilotEditorialCurrent;
  purpose: AutopilotEditorialPurpose;
  startedAt: string;
  /** Steps carried out: the marker of progress of the task (so that the autopilot never takes two phases for one repeated step). */
  cursor: number;
  /**
   * The ordinary planning goes on once the overview is applied, when the author delegated the first steps (§9.1): the Director's choice applied
   * the description, and the run reads the brief again and plans the book from it instead of stopping. Absent: the run stops for the author's choice.
   */
  continuePlanning?: true;
  /** The selective autopilot (B04, B34): the units and phases the author chose; the autopilot plans each next phase when the runs before it are over. */
  selection?: EnvironmentSelection;
}

/** What a run is about, structured: the chapter (and the scene) of its scope, whatever its label says. */
export interface AutopilotEditorialUnit {
  runId: string;
  kind: "chapter" | "scene" | "book";
  chapter?: number;
  scene?: string;
  preset?: string;
  label?: string;
}

/** The phase the run in progress is in. */
export interface AutopilotEditorialCurrent {
  runId: string;
  phase?: EditorialPhase;
  round?: number;
  /** The rounds the run is set to make at most. */
  rounds?: number;
}

export const EDITORIAL_DONE_KEPT = 50;
const QUEUE_KEPT = 200;

const UNIT_KINDS = ["chapter", "scene", "book"] as const;

/** The chapter number a scope reference names the old way (`chapter:7`, `chapter:007-slug`), when it does. */
function chapterOfRef(ref: string): number | undefined {
  const match = /^chapter:0*(\d+)(?:-|$)/.exec(ref);
  return match ? Number(match[1]) : undefined;
}

/** The scene a scope reference names by its slot (`scene:007-the-wreck#003-arrival`: «3»); a scene named by its uid has no number to read. */
function sceneOfRef(ref: string): string | undefined {
  const match = /^scene:[^#]*#0*(\d+)(?:-|$)/.exec(ref);
  return match ? match[1] : undefined;
}

/** The unit of a run: its scope as chapter, scene or book. */
export function editorialUnitOfScope(runId: string, scope: Pick<EditorialRunState["config"]["scope"], "kind" | "ref" | "chapter" | "label">, preset?: string): AutopilotEditorialUnit {
  const chapter = scope.chapter ?? chapterOfRef(scope.ref);
  const scene = scope.kind === "scene" || scope.kind === "paragraph" ? sceneOfRef(scope.ref) : undefined;
  const kind: AutopilotEditorialUnit["kind"] = scope.kind === "scene" || scope.kind === "paragraph" ? "scene" : scope.kind === "chapter" || (scope.kind === "finding" && chapter !== undefined) ? "chapter" : "book";
  const label = readLabel(scope.label, DONE_SCOPE_MAX);
  const name = readLabel(preset, DONE_PRESET_MAX);
  return { runId, kind, ...(chapter !== undefined && kind !== "book" ? { chapter } : {}), ...(scene ? { scene } : {}), ...(name ? { preset: name } : {}), ...(label ? { label } : {}) };
}

function readUnit(entry: unknown): AutopilotEditorialUnit | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Record<string, unknown>;
  if (!isEditorialRunId(record.runId) || !(UNIT_KINDS as readonly string[]).includes(record.kind as string)) return null;
  const chapter = typeof record.chapter === "number" && Number.isSafeInteger(record.chapter) && record.chapter > 0 ? record.chapter : undefined;
  const scene = readLabel(record.scene, 40);
  const preset = readLabel(record.preset, DONE_PRESET_MAX);
  const label = readLabel(record.label, DONE_SCOPE_MAX);
  return { runId: record.runId as string, kind: record.kind as AutopilotEditorialUnit["kind"], ...(chapter !== undefined ? { chapter } : {}), ...(scene ? { scene } : {}), ...(preset ? { preset } : {}), ...(label ? { label } : {}) };
}

function readCurrent(value: unknown): AutopilotEditorialCurrent | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (!isEditorialRunId(record.runId)) return undefined;
  const whole = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : undefined);
  const phase = typeof record.phase === "string" && (EDITORIAL_PHASES as readonly string[]).includes(record.phase) ? (record.phase as EditorialPhase) : undefined;
  const round = whole(record.round);
  const rounds = whole(record.rounds);
  return { runId: record.runId as string, ...(phase ? { phase } : {}), ...(round ? { round } : {}), ...(rounds ? { rounds } : {}) };
}

/**
 * What the run `runId` of the queue is about: the unit made at the start, else the chapter the selection says, else what its record in `done` kept. Nothing for a run
 * the state does not know (an overview, a run of an older record).
 */
export function editorialUnitOf(editorial: AutopilotEditorial, runId: string): AutopilotEditorialUnit | null {
  const queued = editorial.queue?.find((unit) => unit.runId === runId);
  if (queued) return queued;
  const selected = editorial.selection?.units.find((unit) => unit.runIds?.includes(runId));
  if (selected?.chapter !== undefined) return { runId, kind: "chapter", chapter: selected.chapter };
  const ended = editorial.done.find((entry) => entry.runId === runId);
  if (ended && (ended.chapter !== undefined || ended.scene !== undefined)) return { runId, kind: ended.scene !== undefined ? "scene" : "chapter", ...(ended.chapter !== undefined ? { chapter: ended.chapter } : {}), ...(ended.scene !== undefined ? { scene: ended.scene } : {}), ...(ended.preset ? { preset: ended.preset } : {}), ...(ended.scope ? { label: ended.scope } : {}) };
  return null;
}

/** How long the label of a scope is kept in the record of a run that ended (a label is a title, not a text). */
const DONE_SCOPE_MAX = 200;
const DONE_PRESET_MAX = 60;

/** A label read from a saved state: a text with its spaces made one, cut short; nothing for what is not a text or is empty. */
function readLabel(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}

/** The chapters the book gets when the planning goes on from an overview and the Synopsis has no entry: as many empty entries, the autopilot's, for the plan to fill. */
export const DEFAULT_PLAN_CHAPTERS = 12;

/** `StartOptions.editorial` checked: the runs to drive (made with `createEditorialRun`/`prepareEditorialRun`), in order. */
export function readEditorialStart(value: unknown): { runs: string[]; purpose: AutopilotEditorialPurpose; selection?: EnvironmentSelection } {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record) throw new Error("editorial must be { runs: [runId…], purpose? }.");
  const runs = Array.isArray(record.runs) ? record.runs : typeof record.runId === "string" ? [record.runId] : [];
  // The selection of the selective autopilot (`prepareEnvironmentRuns`), when the start carries one: read softly, refused when it is not one.
  const selection = record.selection === undefined ? null : normalizeEnvironmentSelection(record.selection);
  if (record.selection !== undefined && !selection) throw new Error("editorial.selection is not a selection of units and phases (prepareEnvironmentRuns).");
  // No run is a start only for a selection that has work of its own (the Ghostwriter's proposals of chapters not written yet).
  if ((!runs.length && !environmentSelectionPending(selection ?? undefined)) || runs.length > 200 || !runs.every(isEditorialRunId)) throw new Error("editorial.runs must list editorial run ids (run-…), at most 200.");
  const purpose = record.purpose === "overview" || record.purpose === "campaign" ? record.purpose : "run";
  return { runs: [...new Set(runs as string[])], purpose, ...(selection ? { selection } : {}) };
}

/** The scope and the preset of a record of a run that ended, read softly (an older record has none). */
function doneLabels(entry: Record<string, unknown>): { scope?: string; preset?: string; chapter?: number; scene?: string } {
  const scope = readLabel(entry.scope, DONE_SCOPE_MAX);
  const preset = readLabel(entry.preset, DONE_PRESET_MAX);
  const chapter = typeof entry.chapter === "number" && Number.isSafeInteger(entry.chapter) && entry.chapter > 0 ? entry.chapter : undefined;
  const scene = readLabel(entry.scene, 40);
  return { ...(scope ? { scope } : {}), ...(preset ? { preset } : {}), ...(chapter !== undefined ? { chapter } : {}), ...(scene ? { scene } : {}) };
}

/** The editorial part of a saved state, read softly: what is not of its shape is left out. */
export function normalizeAutopilotEditorial(value: unknown): AutopilotEditorial | undefined {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record) return undefined;
  const runs = Array.isArray(record.runs) ? (record.runs as unknown[]).filter(isEditorialRunId) : [];
  const done = Array.isArray(record.done)
    ? (record.done as unknown[]).filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object").filter((entry) => isEditorialRunId(entry.runId) && typeof entry.status === "string" && typeof entry.at === "string").map((entry) => ({ runId: entry.runId as string, status: entry.status as EditorialRunStatus, at: entry.at as string, ...(typeof entry.message === "string" ? { message: entry.message } : {}), ...doneLabels(entry) })).slice(-EDITORIAL_DONE_KEPT)
    : [];
  const selection = record.selection === undefined ? null : normalizeEnvironmentSelection(record.selection);
  const queue = Array.isArray(record.queue) ? (record.queue as unknown[]).map(readUnit).filter((unit): unit is AutopilotEditorialUnit => unit !== null).slice(0, QUEUE_KEPT) : [];
  const current = readCurrent(record.current);
  // A selection is kept once its work is done too (what it made and what it held, until the next start takes the record away).
  if (!runs.length && !done.length && !selection) return undefined;
  return {
    runs,
    done,
    purpose: record.purpose === "overview" || record.purpose === "campaign" ? record.purpose : "run",
    startedAt: typeof record.startedAt === "string" ? record.startedAt : new Date(0).toISOString(),
    cursor: typeof record.cursor === "number" && Number.isSafeInteger(record.cursor) && record.cursor >= 0 ? record.cursor : 0,
    ...(record.continuePlanning === true ? { continuePlanning: true as const } : {}),
    ...(selection ? { selection } : {}),
    ...(queue.length ? { queue } : {}),
    ...(current && runs.includes(current.runId) ? { current } : {}),
  };
}

/** Whether the overview the run began with was applied (the author delegated the choice and it was valid): the planning can go on from it. */
export function overviewApplied(editorial: AutopilotEditorial | undefined): boolean {
  if (!editorial || editorial.purpose !== "overview" || !editorial.continuePlanning || editorial.runs.length) return false;
  const last = editorial.done[editorial.done.length - 1];
  return last?.status === "applied";
}

/**
 * The empty entries (the autopilot's, `origin: autopilot` and no text) the Synopsis gets after its last entry up to `chapters`: the book has that many chapters, and the
 * plan fills them. None when the Synopsis reaches that far already.
 */
export function outlinePlaceholderChanges(outlineChapters: number, chapters: number): BookFileChange[] {
  const changes: BookFileChange[] = [];
  for (let number = outlineChapters + 1; number <= chapters; number += 1) {
    // Every entry is made with its stable uid (D16): the chapter written from it takes the same one.
    changes.push({ path: outlineChapterPath(number), content: serializeOutlineChapter({ number, origin: "autopilot", frontmatter: { uid: newUid("chapter") } }), expectedHash: null });
  }
  return changes;
}

/** How many loops the message names before it says «and N more». */
const MESSAGE_LISTED = 3;

/** The labels of what the loops that ended were about, as many as the message names, and how many loops that leaves out (the ones with no label, and the ones past the list). */
function endedScopes(editorial: AutopilotEditorial): { shown: string[]; more: number } {
  const scopes = [...new Set(editorial.done.flatMap((entry) => (entry.scope ? [entry.scope] : [])))];
  const shown = scopes.slice(0, MESSAGE_LISTED);
  return { shown, more: editorial.done.length - editorial.done.filter((entry) => entry.scope && shown.includes(entry.scope)).length };
}

/** What the run says when its editorial runs are over: which loops, when it knows, and how they ended. */
export function editorialReadyMessage(editorial: AutopilotEditorial, language: string): string {
  const italian = isItalian(language);
  const ended = editorial.done.length;
  const approved = editorial.done.filter((entry) => entry.status === "approved").length;
  const human = editorial.done.filter((entry) => entry.status === "needs_human" || entry.status === "incomplete" || entry.status === "budget_exhausted" || entry.status === "failed").length;
  const { shown, more } = endedScopes(editorial);
  const names = shown.length ? `${shown.join(", ")}${more ? (italian ? ` ${more === 1 ? "e un altro" : `e altri ${more}`}` : ` and ${more} more`) : ""}` : "";
  const head = ended === 1
    ? shown.length ? (italian ? `Il giro su «${shown[0]}» è finito` : `The run on “${shown[0]}” is over`) : italian ? "Il giro editoriale è finito" : "The editorial run is over"
    : `${italian ? `${ended} giri editoriali sono finiti` : `${ended} editorial runs are over`}${names ? ` (${names})` : ""}`;
  if (italian) {
    return [
      `${head}: le proposte ti aspettano nello Studio, accanto alla versione attuale.`,
      approved ? `${approved === 1 ? "Uno approvato" : `${approved} approvati`} dal Direttore.` : "",
      human ? `${human === 1 ? "Uno chiede" : `${human} chiedono`} una tua decisione.` : "",
    ].filter(Boolean).join(" ");
  }
  return [
    `${head}: the proposals wait for you in the Studio, next to the active version.`,
    approved ? `${approved} approved by the Director.` : "",
    human ? `${human} ${human === 1 ? "needs" : "need"} your decision.` : "",
  ].filter(Boolean).join(" ");
}

/** What each phase of an editorial run is, in a few words, for the title of the step that carried it out. */
const PHASE_WORDS: Record<EditorialPhase, { en: string; it: string }> = {
  ideate: { en: "ideas", it: "idee" },
  provoke: { en: "provocations", it: "provocazioni" },
  guard: { en: "defences", it: "difese" },
  materialize: { en: "the version", it: "la versione" },
  review: { en: "review", it: "revisione" },
  counter: { en: "answers to the provocations", it: "risposte alle provocazioni" },
  "reader-ideas": { en: "ideas from the readers", it: "idee dei lettori" },
  decide: { en: "the Director decides", it: "il Direttore decide" },
  research: { en: "research", it: "ricerca" },
  redecide: { en: "the Director decides with the research", it: "il Direttore decide con la ricerca" },
  "final-materialize": { en: "the final version", it: "la versione finale" },
  "final-validate": { en: "the final check", it: "il controllo finale" },
};

/**
 * The title of a step of an editorial run once it is over: what the run was about (the label of its scope), and the round and what the step did, or how the run ended. The planner
 * names the step before it knows which run it is (the generic «The editorial room works on a round»); this is what the list of what was done keeps, so that its lines are not all alike.
 */
export function editorialStepTitle(run: Pick<EditorialRunState, "config">, language: string, step: { round?: number; phase?: EditorialPhase } | { ended: EditorialRunStatus } | null): string {
  const italian = isItalian(language);
  const label = run.config.scope.label.replace(/\s+/g, " ").trim().slice(0, 120);
  const head = label ? (italian ? `Giro editoriale su «${label}»` : `Editorial run on “${label}”`) : italian ? "Giro editoriale" : "Editorial run";
  if (step && "ended" in step) {
    const word = { cancelled: { en: "cancelled", it: "annullato" }, failed: { en: "failed", it: "non riuscito" }, budget_exhausted: { en: "out of budget", it: "budget esaurito" } }[step.ended as string as "cancelled" | "failed" | "budget_exhausted"] ?? { en: "finished", it: "finito" };
    return `${head}: ${italian ? word.it : word.en}`;
  }
  const words = step?.phase ? PHASE_WORDS[step.phase] : undefined;
  const detail = [step?.round ? (italian ? `giro ${step.round}` : `round ${step.round}`) : "", words ? (italian ? words.it : words.en) : ""].filter(Boolean).join(", ");
  return detail ? `${head}: ${detail}` : head;
}

function moveToDone(state: AutopilotState, run: EditorialRunState, at: string): void {
  const editorial = state.editorial!;
  editorial.runs = editorial.runs.filter((id) => id !== run.config.runId);
  const scope = readLabel(run.config.scope?.label, DONE_SCOPE_MAX);
  const preset = readLabel(run.config.preset, DONE_PRESET_MAX);
  const unit = run.config.scope ? editorialUnitOfScope(run.config.runId, run.config.scope, run.config.preset) : null;
  editorial.done = [...editorial.done.filter((entry) => entry.runId !== run.config.runId), { runId: run.config.runId, status: run.status, at, ...(run.stop?.message ? { message: run.stop.message } : {}), ...(scope ? { scope } : {}), ...(preset ? { preset } : {}), ...(unit?.chapter !== undefined ? { chapter: unit.chapter } : {}), ...(unit?.scene ? { scene: unit.scene } : {}) }].slice(-EDITORIAL_DONE_KEPT);
  if (editorial.current?.runId === run.config.runId) delete editorial.current;
}

/**
 * One step of the autopilot over the editorial run in progress: one phase of it (its independent calls at the same time, within `limits.concurrency`), recorded
 * in the run's own file and committed with the autopilot's state. A run that is over (or gone) is moved to `done`, and the next one begins.
 */
export async function runEditorialTask(ctx: TaskContext): Promise<TaskResult> {
  const italian = isItalian(ctx.language);
  const editorial = ctx.state.editorial;
  const runId = editorial?.runs[0];
  if (editorial && !runId && environmentSelectionPending(editorial.selection)) {
    // The run of a unit of the pilot is over (or none has begun): finish the unit, or make the next one (its run is created now), or close the stage.
    editorial.cursor += 1;
    // What the pilot asks of the model goes through the autopilot's own client (its route, its records, its costs, its budget).
    const advanced = await advanceEnvironmentSelection(ctx.store, editorial.selection!, editorial.done, { now: ctx.now, plan: ctx.state.options.pilot ?? null, ports: { ai: (request) => ctx.ai(request), now: ctx.now, signal: ctx.signal } });
    editorial.selection = advanced.selection;
    editorial.runs = advanced.runs;
    if (advanced.plan) ctx.state.options = { ...ctx.state.options, pilot: advanced.plan };
    return { changes: advanced.changes, summary: advanced.summary };
  }
  if (!editorial || !runId) return { changes: [], summary: italian ? "Nessun giro editoriale da portare avanti." : "No editorial run to carry on." };
  editorial.cursor += 1;
  const at = ctx.now().toISOString();
  const read = await readEditorialRunFromStore(ctx.store, runId).catch((error: unknown) => {
    ctx.insight("warning", italian ? `Il giro editoriale ${runId} non si legge: viene lasciato com'è.` : `The editorial run ${runId} cannot be read: it is left as it is.`, error instanceof Error ? error.message : String(error));
    return null;
  });
  if (!read) {
    editorial.runs = editorial.runs.filter((id) => id !== runId);
    editorial.done = [...editorial.done, { runId, status: "failed" as const, at, message: "The run cannot be read." }].slice(-EDITORIAL_DONE_KEPT);
    return { changes: [], summary: italian ? "Giro editoriale saltato." : "Editorial run skipped." };
  }
  let run = read.state;
  if (EDITORIAL_FINAL_STATUSES.includes(run.status)) {
    moveToDone(ctx.state, run, at);
    return { changes: [], summary: italian ? "Giro editoriale già concluso." : "Editorial run already over.", title: editorialStepTitle(run, ctx.language, { ended: run.status }) };
  }
  // What the author answered to the questions of this run (`authorChoiceEffect`) goes into the Director's decision of the round before the run is planned: the next version follows it.
  let effectApplied = false;
  const effect = ctx.state.authorChoiceEffect;
  if (effect?.runId === runId) {
    const applied = applyChoiceEffect(run, effect, at, Boolean(ctx.state.authorChoiceDone?.includes(choiceExtensionKey(runId))));
    run = applied.run;
    if (applied.extended) markChoiceHandled(ctx.state, choiceExtensionKey(runId));
    effectApplied = applied.run !== read.state;
    delete ctx.state.authorChoiceEffect;
  }
  const services = editorialServicesFor(ctx.bookId);
  const material = await loadEditorialMaterial(ctx.store, run, { snapshot: ctx.snapshot });
  const payloads = await loadEditorialPayloads(ctx.store, run);
  const defaults = await editorialDefaults(ctx.store, run, material, { auditors: !services.auditors, plannerContext: !services.plannerContext });
  const context = { ...(services.plannerContext?.(run, material) ?? defaults.plannerContext ?? {}), elapsedMinutes: run.usage.ms / 60_000 };
  const plan = planEditorialSteps({ ...run, status: "running" }, context);
  for (const skip of plan.skips ?? []) run = recordStep(run, skip.step, { status: "skipped", reason: skip.reason }, at);
  // The author's choices (`options.authorChoices`): at the end of a round or of the loops of the unit, the Director first brings the author the plot choices, and the run waits for the answer.
  const asked = await editorialChoicesStep(ctx, { editorial, run, plan, material, payloads, ...(effectApplied ? { write: { path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: read.hash } } : {}) });
  if (asked) return asked;
  const changes: BookFileChange[] = [];
  if (plan.kind === "stop") {
    run = stopRun(run, plan.status, plan.code, plan.message, at);
    const finalized = run.status === "paused" || run.status === "awaiting_human" ? null : services.finalize ? await services.finalize({ store: ctx.store, state: run, ai: ctx.ai, now: ctx.now, language: ctx.language }) : await finalizeEditorialRun({ store: ctx.store, ai: ctx.ai, now: ctx.now, language: run.config.language }, { state: run });
    if (finalized) {
      run = finalized.state;
      changes.push(...finalized.changes);
    }
    changes.push({ path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: read.hash });
    moveToDone(ctx.state, run, at);
    ctx.insight(run.status === "approved" ? "ok" : run.status === "completed_proposed" ? "info" : "warning", italian ? `Giro editoriale concluso: ${run.config.scope.label}` : `Editorial run over: ${run.config.scope.label}`, run.stop?.message ?? "", { code: "editorialRunEnded" });
    return { changes, summary: run.stop?.message ?? run.status, title: editorialStepTitle(run, ctx.language, { ended: run.status }) };
  }
  // The independent calls of the phase run at the same time, within the run's `limits.concurrency`, through the autopilot's own client (its route, its
  // records, its costs and its budget; the step's signal stops a call on a pause). Each reply is saved by the autopilot as it completes, so when one call
  // fails the others are not lost: the failure (a stop first) is the autopilot's to handle — its retries, a pause — and the step executed
  // again takes the saved replies and asks only the call that failed (B57, B59).
  const stepPorts = { ai: ctx.ai, now: ctx.now, signal: ctx.signal, ...(services.research ? { research: services.research } : {}), ...(services.auditors ? { auditors: services.auditors(run, material) } : defaults.auditors ? { auditors: defaults.auditors } : {}), providers: { graph: graphContextProvider(ctx.store), ...services.providers } };
  // The run waits for its research (§12): written before anything is asked, so that the run says so while it waits, and a step executed again
  // after a stop adopts the report each research saved instead of asking it again.
  let runHash = read.hash;
  if (plan.steps.length && plan.steps.every((step) => step.phase === "research")) {
    run = awaitingResearch(run, plan.steps, at);
    await ctx.store.commit([{ path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: runHash }], `Editorial: ${run.config.preset} waits for its research`);
    runHash = (await readEditorialRunFromStore(ctx.store, runId))?.hash ?? runHash;
  }
  const planned = run;
  const first = plan.steps[0];
  editorial.current = { runId, ...(first?.phase ? { phase: first.phase } : {}), ...(first?.round ? { round: first.round } : {}), ...(run.config.rounds?.count ? { rounds: run.config.rounds.count } : {}) };
  ctx.progressed?.();
  const settled = await executeEditorialPhase(plan.steps, run.config.limits.concurrency, (step) => executeEditorialStep(stepPorts, planned, step, material, payloads));
  const failure = phaseFailure(settled);
  if (failure !== undefined) throw failure;
  const outcomes = settled.map((entry) => entry.result!);
  for (const [index, step] of plan.steps.entries()) {
    run = recordStep(run, step, outcomes[index].outcome, at);
    changes.push(...outcomes[index].files);
  }
  // A run that waited for an agent goes on: its reason goes with the wait.
  if (run.status === "awaiting_agent") delete run.stop;
  run = { ...run, status: "running", ...(ctx.state.runner?.runId ? { autopilotRun: ctx.state.runner.runId } : {}) };
  changes.push({ path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: runHash });
  const phase = plan.steps[0]?.phase;
  const round = plan.steps[0]?.round;
  const summary = plan.steps.length
    ? `${italian ? "Giro" : "Round"} ${round}, ${phase}: ${plan.steps.map((step, index) => `${step.participant} ${stepSummary(outcomes[index].outcome)}`).join("; ")}`.slice(0, 400)
    : italian ? "Partecipanti saltati con il loro motivo." : "Participants skipped with their reason.";
  return { changes, summary, title: editorialStepTitle(run, ctx.language, { ...(round !== undefined ? { round } : {}), ...(phase ? { phase } : {}) }) };
}

/** Whether an error is a conflict on the state of an editorial run (another host advanced it): the step is then repeated from what it recorded. */
export function isEditorialConflict(error: unknown): boolean {
  return isBookConflictError(error);
}

/**
 * The change that says, in the run's own file, that the run waits for an agent (`awaiting_agent`, stop code `agent_unavailable`): what the autopilot writes when it
 * pauses because a participant could not be reached after the client tried every integration (D12). Its saved replies stay; the next step of the autopilot goes on
 * from the participant that failed. No change for a run that is gone, cannot be read, or has ended.
 */
export async function editorialAwaitingChange(store: TaskContext["store"], runId: string, reason: string, at: string): Promise<BookFileChange[]> {
  const read = await readEditorialRunFromStore(store, runId).catch(() => null);
  if (!read || EDITORIAL_FINAL_STATUSES.includes(read.state.status)) return [];
  const waiting: EditorialRunState = { ...read.state, status: "awaiting_agent", stop: { code: "agent_unavailable", message: reason.slice(0, 600), at }, updatedAt: at, version: read.state.version + 1 };
  return [{ path: runStatePath(runId), content: serializeEditorialRun(waiting), expectedHash: read.hash }];
}

/**
 * The overview run a start begins with when the book has no description (§9.1): the Brainstormer proposes the overview of the work (premise, themes,
 * messages, experience, conflicts, development, the hypotheses where the author said nothing), the room reviews it, the Director decides; the
 * result is a proposal for the author, never written over her files. What the brief says (genre, audience, the plot notes) is its material.
 */
export function overviewRequest(brief: AutopilotBrief, language: string, state: Pick<AutopilotState, "options">): EditorialRunRequest {
  const italian = isItalian(language);
  const notes = [
    brief.genre ? (italian ? `Genere: ${brief.genre}.` : `Genre: ${brief.genre}.`) : "",
    brief.audience ? (italian ? `Pubblico: ${brief.audience}.` : `Audience: ${brief.audience}.`) : "",
    brief.synopsis ? (italian ? `Appunti di trama dell'autore: ${brief.synopsis.slice(0, 3000)}` : `The author's plot notes: ${brief.synopsis.slice(0, 3000)}`) : "",
  ].filter(Boolean).join(" ");
  // The first steps may be delegated (§9.1): with the author's policy for the Synopsis the Director chooses, or the overview replaces nothing (there
  // is no description) and is adopted; otherwise it waits for the author.
  const policy = normalizeExistingContentPolicy(state.options.existing).synopsis;
  const apply = policy === "delegate" ? "delegate" : policy === "replace" ? "replace" : "ask";
  return {
    preset: "book-overview",
    mode: "create",
    apply,
    scope: { kind: "book", ref: "book:self", label: italian ? "La descrizione del libro" : "The description of the book" },
    objective: [italian ? "L'autore non ha ancora scritto la descrizione del libro: proponi la visione d'insieme dell'opera. Dove l'autore non ha detto nulla, fai ipotesi e dichiarale." : "The author has not written the description of the book yet: propose the overview of the work. Where the author said nothing, make hypotheses and say so.", notes].filter(Boolean).join(" "),
    rounds: { count: 2, mode: "up-to" },
    participants: { readers: state.options.readersOnPlan ? ["standard-general", "standard-emotional"] : [] },
    language,
  };
}
