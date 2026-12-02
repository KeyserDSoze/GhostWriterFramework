import { isBookConflictError, type BookFileChange } from "../book/store.js";
import { loadEditorialMaterial } from "../editorial/material.js";
import { planEditorialSteps } from "../editorial/planner.js";
import { readEditorialRunFromStore, loadEditorialPayloads } from "../editorial/driver.js";
import { isEditorialRunId, runStatePath, serializeEditorialRun } from "../editorial/run-store.js";
import { editorialServicesFor } from "../editorial/services.js";
import { recordStep, stopRun, type EditorialStepOutcome } from "../editorial/state.js";
import { executeEditorialStep, stepSummary } from "../editorial/steps.js";
import { finalizeEditorialRun } from "../editorial/finalize.js";
import { existingApplyPolicy, normalizeExistingContentPolicy } from "./existing-content.js";
import { normalizeDesignStart } from "./design.js";
import type { DesignStartInput } from "./types.js";
import { editorialDefaults } from "../editorial/defaults.js";
import { graphContextProvider } from "../editorial/providers.js";
import { EDITORIAL_FINAL_STATUSES, type EditorialRunState, type EditorialRunStatus } from "../editorial/types.js";
import { isItalian } from "../util/text.js";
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
  /** The runs that ended in this session, with how they ended. */
  done: Array<{ runId: string; status: EditorialRunStatus; at: string; message?: string }>;
  purpose: AutopilotEditorialPurpose;
  startedAt: string;
  /** Steps carried out: the marker of progress of the task (so that the autopilot never takes two phases for one repeated step). */
  cursor: number;
  /**
   * The design to begin once the overview is adopted, when the author delegated the first steps (§9.1): the Director's choice applied the
   * description, and the run goes on with the design from it instead of stopping. Absent: the run stops for the author's choice.
   */
  continueDesign?: DesignStartInput;
}

export const EDITORIAL_DONE_KEPT = 50;

/** `StartOptions.editorial` checked: the runs to drive (made with `createEditorialRun`/`prepareEditorialRun`), in order. */
export function readEditorialStart(value: unknown): { runs: string[]; purpose: AutopilotEditorialPurpose } {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record) throw new Error("editorial must be { runs: [runId…], purpose? }.");
  const runs = Array.isArray(record.runs) ? record.runs : typeof record.runId === "string" ? [record.runId] : [];
  if (!runs.length || runs.length > 200 || !runs.every(isEditorialRunId)) throw new Error("editorial.runs must list editorial run ids (run-…), at most 200.");
  const purpose = record.purpose === "overview" || record.purpose === "campaign" ? record.purpose : "run";
  return { runs: [...new Set(runs as string[])], purpose };
}

/** The editorial part of a saved state, read softly: what is not of its shape is left out. */
export function normalizeAutopilotEditorial(value: unknown): AutopilotEditorial | undefined {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record) return undefined;
  const runs = Array.isArray(record.runs) ? (record.runs as unknown[]).filter(isEditorialRunId) : [];
  const done = Array.isArray(record.done)
    ? (record.done as unknown[]).filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object").filter((entry) => isEditorialRunId(entry.runId) && typeof entry.status === "string" && typeof entry.at === "string").map((entry) => ({ runId: entry.runId as string, status: entry.status as EditorialRunStatus, at: entry.at as string, ...(typeof entry.message === "string" ? { message: entry.message } : {}) })).slice(-EDITORIAL_DONE_KEPT)
    : [];
  if (!runs.length && !done.length) return undefined;
  return {
    runs,
    done,
    purpose: record.purpose === "overview" || record.purpose === "campaign" ? record.purpose : "run",
    startedAt: typeof record.startedAt === "string" ? record.startedAt : new Date(0).toISOString(),
    cursor: typeof record.cursor === "number" && Number.isSafeInteger(record.cursor) && record.cursor >= 0 ? record.cursor : 0,
    ...(continueDesignOf(record.continueDesign) ? { continueDesign: continueDesignOf(record.continueDesign)! } : {}),
  };
}

function continueDesignOf(value: unknown): DesignStartInput | undefined {
  if (!value || typeof value !== "object") return undefined;
  try {
    const read = normalizeDesignStart(value);
    return read && typeof read === "object" ? read : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the overview the run began with was applied (the author delegated the choice and it was valid): the design can begin from it. */
export function overviewApplied(editorial: AutopilotEditorial | undefined): boolean {
  if (!editorial || editorial.purpose !== "overview" || !editorial.continueDesign || editorial.runs.length) return false;
  const last = editorial.done[editorial.done.length - 1];
  return last?.status === "applied";
}

/** What the run says when its editorial runs are over. */
export function editorialReadyMessage(editorial: AutopilotEditorial, language: string): string {
  const italian = isItalian(language);
  const ended = editorial.done.length;
  const approved = editorial.done.filter((entry) => entry.status === "approved").length;
  const human = editorial.done.filter((entry) => entry.status === "needs_human" || entry.status === "incomplete" || entry.status === "budget_exhausted" || entry.status === "failed").length;
  if (italian) {
    return [
      `${ended === 1 ? "Il giro editoriale è finito" : `${ended} giri editoriali sono finiti`}: le proposte ti aspettano nello Studio, accanto alla versione attuale.`,
      approved ? `${approved === 1 ? "Uno approvato" : `${approved} approvati`} dal Direttore.` : "",
      human ? `${human === 1 ? "Uno chiede" : `${human} chiedono`} una tua decisione.` : "",
    ].filter(Boolean).join(" ");
  }
  return [
    `${ended === 1 ? "The editorial run is over" : `${ended} editorial runs are over`}: the proposals wait for you in the Studio, next to the active version.`,
    approved ? `${approved} approved by the Director.` : "",
    human ? `${human} ${human === 1 ? "needs" : "need"} your decision.` : "",
  ].filter(Boolean).join(" ");
}

function moveToDone(state: AutopilotState, run: EditorialRunState, at: string): void {
  const editorial = state.editorial!;
  editorial.runs = editorial.runs.filter((id) => id !== run.config.runId);
  editorial.done = [...editorial.done.filter((entry) => entry.runId !== run.config.runId), { runId: run.config.runId, status: run.status, at, ...(run.stop?.message ? { message: run.stop.message } : {}) }].slice(-EDITORIAL_DONE_KEPT);
}

/**
 * One step of the autopilot over the editorial run in progress: one phase of it (its independent calls at the same time), recorded in the
 * run's own file and committed with the autopilot's state. A run that is over (or gone) is moved to `done`, and the next one begins.
 */
export async function runEditorialTask(ctx: TaskContext): Promise<TaskResult> {
  const italian = isItalian(ctx.language);
  const editorial = ctx.state.editorial;
  const runId = editorial?.runs[0];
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
    return { changes: [], summary: italian ? "Giro editoriale già concluso." : "Editorial run already over." };
  }
  const services = editorialServicesFor(ctx.bookId);
  const material = await loadEditorialMaterial(ctx.store, run, { snapshot: ctx.snapshot });
  const payloads = await loadEditorialPayloads(ctx.store, run);
  const defaults = await editorialDefaults(ctx.store, run, material, { auditors: !services.auditors, plannerContext: !services.plannerContext });
  const context = { ...(services.plannerContext?.(run, material) ?? defaults.plannerContext ?? {}), elapsedMinutes: run.usage.ms / 60_000 };
  const plan = planEditorialSteps({ ...run, status: "running" }, context);
  for (const skip of plan.skips ?? []) run = recordStep(run, skip.step, { status: "skipped", reason: skip.reason }, at);
  const changes: BookFileChange[] = [];
  if (plan.kind === "stop") {
    run = stopRun(run, plan.status, plan.code, plan.message, at);
    const finalized = run.status === "paused" ? null : services.finalize ? await services.finalize({ store: ctx.store, state: run, ai: ctx.ai, now: ctx.now, language: ctx.language }) : await finalizeEditorialRun({ store: ctx.store, ai: ctx.ai, now: ctx.now, language: run.config.language }, { state: run });
    if (finalized) {
      run = finalized.state;
      changes.push(...finalized.changes);
    }
    changes.push({ path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: read.hash });
    moveToDone(ctx.state, run, at);
    ctx.insight(run.status === "approved" ? "ok" : run.status === "completed_proposed" ? "info" : "warning", italian ? `Giro editoriale concluso: ${run.config.scope.label}` : `Editorial run over: ${run.config.scope.label}`, run.stop?.message ?? "", { code: "editorialRunEnded" });
    return { changes, summary: run.stop?.message ?? run.status };
  }
  const outcomes: Array<{ outcome: EditorialStepOutcome; files: BookFileChange[] }> = [];
  for (const step of plan.steps) {
    // The autopilot's own client: its route, its record, its costs and its budget; the step's signal stops a call on a pause.
    outcomes.push(await executeEditorialStep({ ai: ctx.ai, now: ctx.now, signal: ctx.signal, ...(services.research ? { research: services.research } : {}), ...(services.auditors ? { auditors: services.auditors(run, material) } : defaults.auditors ? { auditors: defaults.auditors } : {}), providers: { graph: graphContextProvider(ctx.store), ...services.providers } }, run, step, material, payloads));
  }
  for (const [index, step] of plan.steps.entries()) {
    run = recordStep(run, step, outcomes[index].outcome, at);
    changes.push(...outcomes[index].files);
  }
  run = { ...run, status: "running", ...(ctx.state.runner?.runId ? { autopilotRun: ctx.state.runner.runId } : {}) };
  changes.push({ path: runStatePath(runId), content: serializeEditorialRun(run), expectedHash: read.hash });
  const phase = plan.steps[0]?.phase;
  const round = plan.steps[0]?.round;
  const summary = plan.steps.length
    ? `${italian ? "Giro" : "Round"} ${round}, ${phase}: ${plan.steps.map((step, index) => `${step.participant} ${stepSummary(outcomes[index].outcome)}`).join("; ")}`.slice(0, 400)
    : italian ? "Partecipanti saltati con il loro motivo." : "Participants skipped with their reason.";
  return { changes, summary };
}

/** Whether an error is a conflict on the state of an editorial run (another host advanced it): the step is then repeated from what it recorded. */
export function isEditorialConflict(error: unknown): boolean {
  return isBookConflictError(error);
}

/**
 * The run a design becomes when the autopilot has already written chapters of the book (A13): not a refusal — the room works on the Synopsis
 * again, the versions of the entries are alternatives in the drafts beside the active ones (or chosen as the author's policy for what exists
 * says), the prose stays as it is, and the objective says which chapters are written, so that adopting a changed entry is known to leave its
 * prose to rewrite (in the drafts, never overwritten).
 */
export function writtenDesignRequest(brief: AutopilotBrief, language: string, state: Pick<AutopilotState, "options">, written: readonly number[]): EditorialRunRequest {
  const italian = isItalian(language);
  const list = [...written].sort((left, right) => left - right).join(", ");
  const many = written.length > 1;
  const impact = italian
    ? `${many ? `I capitoli ${list} sono già scritti` : `Il capitolo ${list} è già scritto`}: le modifiche alle loro voci restano alternative nelle bozze accanto alla Sinossi attiva, e adottarne una lascia da riscrivere la prosa di quel capitolo (nelle bozze, mai sovrascritta).`
    : `${many ? `Chapters ${list} are` : `Chapter ${list} is`} already written: changes to their entries stay alternatives in the drafts beside the active Synopsis, and adopting one leaves that chapter's prose to rewrite (in the drafts, never overwritten).`;
  return {
    preset: "synopsis",
    mode: "review",
    scope: { kind: "book", ref: "book:self", label: italian ? "La Sinossi del libro" : "The Synopsis of the book" },
    objective: [italian ? "Rivedi la progettazione del libro e proponi come migliorarla." : "Review the design of the book and propose how to improve it.", impact, brief.idea.trim() ? "" : italian ? "Il libro non ha una descrizione: lavora dalla Sinossi e dai capitoli scritti." : "The book has no description: work from the Synopsis and the written chapters."].filter(Boolean).join(" "),
    rounds: { count: 2, mode: "up-to" },
    apply: existingApplyPolicy(normalizeExistingContentPolicy(state.options.existing).synopsis),
    participants: { readers: state.options.readersOnPlan ? ["standard-general", "standard-emotional"] : [] },
    language,
  };
}

/**
 * The overview run a design begins with when the book has no description: the Brainstormer proposes the overview of the work (premise, themes,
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
