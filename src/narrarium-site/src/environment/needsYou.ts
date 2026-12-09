import type { PilotActionId, PilotSummary } from "narrarium-engine";
import type { ActiveBook } from "@/autopilot/activeBooks";
import type { HubState } from "@/autopilot/hubModel";
import { autopilotLiveHref } from "@/autopilot/pageRoute";
import { pilotDialogHref, pilotEffect, pilotText, pilotWaitsOnAuthor } from "@/autopilot/pilotModel";
import { synopsisStateHref } from "@/environment/routes";
import type { OutlineCounts } from "@/outline/entryState";

/**
 * What waits for the author in a book, as one short list with the way to each: what the pilot waits on (a stage that ended, a choice to make, an upstream to approve: first), the drafts of the Synopsis to choose, the entries to approve, and what the autopilot asks. Each count is the one the
 * Synopsis shows for the same filter (`outlineCounts`), and the autopilot's is the state its card says (`activeBooks`): nothing is counted twice or told differently. The state of the repository
 * is not here: its banner is on every page of the book already.
 */
export type NeedItem =
  | { kind: "pilot"; action: PilotActionId; label: string; href: string }
  | { kind: "drafts"; count: number; href: string }
  | { kind: "approve"; count: number; href: string }
  | { kind: "autopilot"; state: HubState; href: string };

export function needsYou(input: { bookId: string; counts: Pick<OutlineCounts, "byFilter"> | null; autopilot: Pick<ActiveBook, "kind" | "state"> | null; pilot?: Pick<PilotSummary, "next" | "plan" | "stoppedAt"> | null; language?: string }): NeedItem[] {
  const needs: NeedItem[] = [];
  if (input.pilot && pilotWaitsOnAuthor(input.pilot.next, input.pilot)) {
    const { primary, headline } = input.pilot.next;
    const effect = pilotEffect(primary, input.bookId);
    const href = effect.kind === "link" ? effect.to : effect.kind === "dialog" ? pilotDialogHref(input.bookId, primary) : autopilotLiveHref(input.bookId);
    needs.push({ kind: "pilot", action: primary.id, label: `${pilotText(headline, input.language)} — ${pilotText(primary.label, input.language)}`, href });
  }
  if (input.autopilot?.kind === "attention") needs.push({ kind: "autopilot", state: input.autopilot.state, href: autopilotLiveHref(input.bookId) });
  const drafts = input.counts?.byFilter.decision ?? 0;
  if (drafts > 0) needs.push({ kind: "drafts", count: drafts, href: synopsisStateHref(input.bookId, "decision") });
  const approve = input.counts?.byFilter.toApprove ?? 0;
  if (approve > 0) needs.push({ kind: "approve", count: approve, href: synopsisStateHref(input.bookId, "toApprove") });
  return needs;
}
