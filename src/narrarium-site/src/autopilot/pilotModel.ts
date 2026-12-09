import type { AutopilotStateSummary, PilotAction, PilotActionId, PilotNext, PilotStageId, PilotSummary, StageProgress } from "narrarium-engine";
import { autopilotLiveHref, planningHref } from "@/autopilot/pageRoute";
import { scriptingHref, synopsisStateHref, writingHref } from "@/environment/routes";

/**
 * What the pages know of the pilot (docs-internal/autopilot-squads-spec.md §4, §7.1): light and pure, with no value imported from the engine, because the live panel, the hub and the shell read it.
 * The engine says everything that is text (`pilotNext`: the labels, the hints, the headline, in English and Italian) and everything that is a number (`pilotProgress`); here is only how a
 * page turns an action of the pilot into something to do (a command, a link, a dialog), where each stage leads, and which language of the engine's texts to show.
 */

export const PILOT_STAGE_ORDER: readonly PilotStageId[] = ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"];
export const PILOT_FAMILIES = ["design", "scripting", "writing"] as const;
export type PilotFamily = (typeof PILOT_FAMILIES)[number];

export function stageFamily(stage: PilotStageId): PilotFamily {
  return stage.split("-")[0] as PilotFamily;
}

export function stageKind(stage: PilotStageId): "create" | "validate" {
  return stage.endsWith("-validate") ? "validate" : "create";
}

export function stageOfFamily(family: PilotFamily, kind: "create" | "validate"): PilotStageId {
  return `${family}-${kind}` as PilotStageId;
}

/** One of the engine's `{ en, it }` texts, in the language of the page (Italian for any `it…`, English otherwise). */
export function pilotText(text: { en: string; it: string }, language: string | undefined): string {
  return (language ?? "en").toLowerCase().startsWith("it") ? text.it : text.en;
}

/** The page where the work of a stage is looked at: the Studio's drafts, the Scripting hub, the Writing hub. */
export function stageHref(bookId: string, stage: PilotStageId): string {
  const family = stageFamily(stage);
  if (family === "design") return `${planningHref(bookId, "studio")}#synopsis-drafts`;
  return family === "scripting" ? scriptingHref(bookId) : writingHref(bookId);
}

/** The query word a link to the live page carries to ask it to open the dialog of an action (`?pilot=start-scripts`), so that the dock and the hub never hold a dialog of their own. */
export const PILOT_PARAM = "pilot";

export type PilotDialogRequest =
  | { kind: "plan"; edit?: boolean }
  | { kind: "stage"; stage: PilotStageId; action: PilotActionId }
  | { kind: "resolve"; level: "design" | "scripting" | "writing" };

/** What an action of the pilot does when it is chosen. */
export type PilotEffect =
  | { kind: "command"; command: "pause" | "resume" | "run-chapter" }
  | { kind: "link"; to: string }
  | { kind: "dialog"; dialog: PilotDialogRequest };

/** The actions that need a decision in a dialog first: starting or continuing a stage, validating, and choosing what comes next. */
const STAGE_DIALOG_ACTIONS: ReadonlySet<PilotActionId> = new Set<PilotActionId>([
  "start-design",
  "continue-design",
  "validate-design",
  "start-scripts",
  "continue-scripts",
  "validate-scripts",
  "start-writing",
  "continue-writing",
  "validate-writing",
]);

/** The action as a thing to do. Pure: a page reads it to draw the button and to act, a test reads it to check every label leads somewhere. */
export function pilotEffect(action: PilotAction, bookId: string): PilotEffect {
  const stage = action.stage;
  switch (action.id) {
    case "pause":
      return { kind: "command", command: "pause" };
    case "retry":
    case "approve-gate":
    case "resume-after-pause":
      return { kind: "command", command: "resume" };
    case "run-one-chapter":
      return { kind: "command", command: "run-chapter" };
    case "answer":
      return { kind: "link", to: `${autopilotLiveHref(bookId)}#autopilot-question` };
    case "decide-design-director":
    case "decide-design-director-missing":
      return { kind: "dialog", dialog: { kind: "resolve", level: "design" } };
    case "decide-scripts-director":
      return { kind: "dialog", dialog: { kind: "resolve", level: "scripting" } };
    case "decide-writing-director":
      return { kind: "dialog", dialog: { kind: "resolve", level: "writing" } };
    case "review-design":
      return { kind: "link", to: stageHref(bookId, "design-create") };
    case "review-scripts":
      return { kind: "link", to: stageHref(bookId, "scripting-create") };
    case "review-writing":
      return { kind: "link", to: stageHref(bookId, "writing-create") };
    case "fix-upstream-design":
      return { kind: "link", to: synopsisStateHref(bookId, "toApprove") };
    case "fix-upstream-scripts":
      return { kind: "link", to: stageHref(bookId, "scripting-validate") };
    case "open-stage":
      return { kind: "link", to: stage ? stageHref(bookId, stage) : autopilotLiveHref(bookId) };
    case "finished-all":
      return { kind: "link", to: `/app/books/${encodeURIComponent(bookId)}` };
    case "change-plan":
    case "plan-next":
    case "finished-plan":
      return { kind: "dialog", dialog: { kind: "plan", edit: true } };
    default:
      if (STAGE_DIALOG_ACTIONS.has(action.id) && stage) return { kind: "dialog", dialog: { kind: "stage", stage, action: action.id } };
      return { kind: "link", to: autopilotLiveHref(bookId) };
  }
}

/** The link that asks the live page to open the dialog of an action (what the dock and the hub use). */
export function pilotDialogHref(bookId: string, action: PilotAction): string {
  return `${autopilotLiveHref(bookId)}?${PILOT_PARAM}=${action.id}${action.stage ? `&stage=${action.stage}` : ""}#pilot-next`;
}

/** The dialog an address asks for (`?pilot=start-scripts&stage=scripting-create`), or `null`. */
export function dialogOfSearch(search: string): PilotDialogRequest | null {
  const params = new URLSearchParams(search);
  const id = params.get(PILOT_PARAM) as PilotActionId | null;
  if (!id) return null;
  const stage = params.get("stage") as PilotStageId | null;
  const effect = pilotEffect({ id, stage: stage && PILOT_STAGE_ORDER.includes(stage) ? stage : null, label: { en: "", it: "" }, hint: { en: "", it: "" } }, "x");
  return effect.kind === "dialog" ? effect.dialog : null;
}

/** Whether the stage is waiting for the author (a decision, an approval upstream): what the needs-you list and the dock call «waiting for you». */
export function stageWaitsForAuthor(progress: StageProgress | undefined): boolean {
  return progress?.state === "waiting-decision" || progress?.state === "blocked";
}

/**
 * The pilot waits on the author (spec §7.1.4): a decision to make, a stop at the end of a stage, an upstream to approve. `plan-next`, the stage's own start/validate after a stop, the decide and
 * review actions count; running, pausing, and the finished states do not.
 */
export function pilotWaitsOnAuthor(next: Pick<PilotNext, "primary"> | null | undefined, summary: Pick<PilotSummary, "plan" | "stoppedAt"> | null | undefined): boolean {
  if (!next) return false;
  const id = next.primary.id;
  if (id === "pause" || id === "finished-all" || id === "finished-plan") return false;
  if (id.startsWith("decide-") || id.startsWith("review-") || id.startsWith("fix-upstream-") || id === "plan-next") return true;
  if (id === "resume-after-pause") return false;
  // A start, continue or validate waits on the author when the plan asked to be asked (`confirmEach`) or stopped at the end of a stage.
  return Boolean(summary?.stoppedAt) || summary?.plan?.confirmEach === true;
}

/**
 * The autopilot stopped at the end of a stage on purpose (the plan said stop here, or asked before each stage): the engine's `summary.pilot.stoppedAt`. Not a pause the author asked for, so the band
 * says «Stage finished» and not «Paused»; nothing is resumed by itself.
 */
export function stageEndStop(summary: Pick<AutopilotStateSummary, "status" | "pilot"> | null | undefined, running: boolean, awaitingPlan = false): boolean {
  return Boolean(summary && !running && !awaitingPlan && summary.status === "paused" && summary.pilot?.stoppedAt);
}

/** The headline of the pilot while the autopilot does not run, as the band, the live panel and the hub's card say it; `null` when the engine has no pilot summary (the older kind of run says its message). */
export function stoppedHeadline(summary: Pick<AutopilotStateSummary, "status" | "pilot"> | null | undefined, language: string | undefined): string | null {
  if (!summary?.pilot || summary.status === "running" || summary.status === "completed") return null;
  return pilotText(summary.pilot.next.headline, language);
}

/** The actions the card of the page leaves to the band and the panels (pause and stop, the error panel, the question card): the card names them in its headline and does not repeat the button, the band keeps theirs. */
export const CARD_LEAVES_TO_BAND: ReadonlySet<string> = new Set(["pause", "retry", "answer"]);
