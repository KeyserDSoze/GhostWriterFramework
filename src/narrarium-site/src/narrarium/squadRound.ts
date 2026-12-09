import { PILOT_STAGES, pilotPreset, preparePilotRuns, resolveStages, splitStage, stageOf, type AutopilotState, type PilotEdit, type PilotEditResult, type PilotPlan, type PilotStageId, type Squad, type SquadFamily, type SquadRoster } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import type { BookEntry } from "@/types/settings";

/**
 * The squad round of a launcher (Scripting, Writing; docs-internal/autopilot-squads-spec.md §7.2): one family's create stage, and its validate stage when asked, over some chapters, with the squad the author chose —
 * the pilot's own machinery, so the Scripting page and the Autopilot are the same thing and the run shows in the Autopilot. With no pilot running it is a plan of two stages that stops after the last one;
 * with one running the chapters (and the stages they need) are added to its plan instead, with the squads it already has.
 */

export interface SquadRoundInput {
  family: SquadFamily;
  chapters: readonly number[];
  squadId: string;
  roster: SquadRoster;
  squads: readonly Squad[];
  defaults?: Partial<Record<SquadFamily, string>>;
  /** Then validate with the squad's validate lineup, and approve what passes. */
  validate: boolean;
  prompt: string;
  /** Make the chapters from their upstream as it is now, even when it is not approved. */
  assumeUpstream: boolean;
}

/** The plan of a one-family round: create (and validate, when asked) on, every other stage off, a stop after the last stage that is on. */
export function squadRoundPlan(input: SquadRoundInput): PilotPlan {
  const create = stageOf(input.family, "create");
  const validate = stageOf(input.family, "validate");
  const chapters = [...new Set(input.chapters)].sort((left, right) => left - right);
  const plan = pilotPreset("auto-book", {
    roster: input.roster,
    squads: input.squads,
    ...(input.defaults ? { defaults: input.defaults } : {}),
    chapters,
    book: false,
    gating: input.assumeUpstream ? "allow-assumed" : "require-upstream",
    // A chapter that already has something gets the new version beside it, as a proposal: the author chooses (the pilot holds a unit with content unless a policy says so).
    existing: { synopsis: "draft", prose: "draft", script: "draft" },
    ...(input.prompt.trim() ? { prompt: input.prompt.trim() } : {}),
  });
  for (const stage of PILOT_STAGES) {
    const mine = splitStage(stage).family === input.family;
    plan.stages[stage] = { on: stage === create || (input.validate && stage === validate), squad: mine ? input.squadId : plan.stages[stage].squad };
  }
  plan.stopAfter = input.validate ? validate : create;
  plan.confirmEach = false;
  // Ticking the box that says «approve if it passes» is the author's consent, given where the round starts.
  plan.directorMayApprove = input.validate;
  delete plan.preset;
  plan.resolved = resolveStages(plan, input.squads);
  return plan;
}

/** What to change in the plan of a pilot that is running so that it also takes these chapters (and the stages of the family): its own squads stay, the stages it does not have take the chosen one. */
export function squadRoundEdit(plan: PilotPlan, input: Pick<SquadRoundInput, "family" | "chapters" | "squadId" | "validate">): PilotEdit {
  const wanted = [stageOf(input.family, "create"), ...(input.validate ? [stageOf(input.family, "validate")] : [])];
  const stages: NonNullable<PilotEdit["stages"]> = {};
  for (const stage of wanted) if (!plan.stages[stage].on) stages[stage] = { on: true, squad: input.squadId };
  const chapters = plan.chapters === "all" ? "all" as const : [...new Set([...plan.chapters, ...input.chapters])].sort((left, right) => left - right);
  const grows = chapters !== "all" && (chapters.length !== plan.chapters.length || chapters.some((number, index) => number !== (plan.chapters as number[])[index]));
  return { ...(Object.keys(stages).length ? { stages } : {}), ...(grows ? { chapters } : {}) };
}

/** The pilot that works now, when the autopilot is running and carries a plan. */
export function runningPilot(state: Pick<AutopilotState, "status" | "options"> | null | undefined): PilotPlan | null {
  if (!state || state.status !== "running") return null;
  return state.options.pilot ?? null;
}

export type SquadRoundOutcome =
  | { status: "started" }
  | { status: "added"; stages: PilotStageId[] }
  | { status: "problems"; problems: string[] }
  | { status: "unsupported" }
  | { status: "refused"; reason: string }
  | { status: "failed"; reason: string };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Starts the round: a plan prepared by the engine (nothing written until it starts) and handed to the autopilot, in this browser or on the personal server as the book is set. */
export async function startSquadRound(input: { book: BookEntry; branch: string; plan: PilotPlan; squads: readonly Squad[]; language?: string; signal?: AbortSignal }): Promise<SquadRoundOutcome> {
  let runtime: Awaited<ReturnType<typeof loadAutopilotRuntime>>;
  try {
    runtime = await loadAutopilotRuntime();
    await runtime.assertEditorialStartReady(input.book.id, input.signal);
  } catch (error) {
    return { status: "refused", reason: reasonOf(error) };
  }
  try {
    const prepared = await preparePilotRuns(createBrowserBookStore(input.book, input.branch), input.plan, { now: new Date(), squads: input.squads, ...(input.language ? { language: input.language } : {}) });
    if (prepared.problems.length) return { status: "problems", problems: prepared.problems };
    try {
      await runtime.start(input.book.id, { options: prepared.options, editorial: { runs: [], purpose: "campaign", selection: prepared.selection } }, { ...(input.signal ? { signal: input.signal } : {}) });
    } catch (error) {
      return { status: "refused", reason: runtime.describeError(error) };
    }
    return { status: "started" };
  } catch (error) {
    return { status: "failed", reason: reasonOf(error) };
  }
}

/** Adds the chapters to the plan that runs now (the autopilot's own `updatePilot`, in this browser or on the server). */
export async function addToRunningPilot(bookId: string, edit: PilotEdit): Promise<SquadRoundOutcome> {
  try {
    const runtime = await loadAutopilotRuntime();
    const update = (runtime as unknown as { updatePilot?: (bookId: string, edit: PilotEdit) => Promise<PilotEditResult> }).updatePilot;
    if (typeof update !== "function") return { status: "unsupported" };
    if (!edit.stages && !edit.chapters) return { status: "added", stages: [] };
    const result = await update.call(runtime, bookId, edit);
    if (result.problems.length) return { status: "problems", problems: result.problems.map((problem) => problem.message) };
    return { status: "added", stages: result.effect.map((entry) => entry.stage) };
  } catch (error) {
    return { status: "failed", reason: reasonOf(error) };
  }
}
