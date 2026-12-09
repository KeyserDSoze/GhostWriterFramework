import { Suspense, lazy, useEffect, useId, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { PilotSummary } from "narrarium-engine";
import "@/i18n/pilot";
import { NextActionCard } from "@/components/autopilot/pilot/NextActionCard";
import { PilotPanel } from "@/components/autopilot/pilot/PilotPanel";
import { dismissProposalsJob } from "@/autopilot/proposalsResolution";
import { dialogOfSearch, PILOT_PARAM, type PilotDialogRequest } from "@/autopilot/pilotModel";
import { withAutopilotTranslations } from "@/i18n/autopilot";

const PilotPlanDialog = lazy(() => import("@/components/autopilot/pilot/PilotPlanDialog"));
const StageDialog = lazy(() => import("@/components/autopilot/pilot/StageDialog"));
const ResolveProposalsDialog = lazy(withAutopilotTranslations(() => import("@/components/autopilot/ResolveProposalsDialog").then((module) => ({ default: module.ResolveProposalsDialog }))));

export interface PilotSectionProps {
  bookId: string;
  /** The pilot as the page read it (`usePagePilot`), and whether it is still being read. */
  pilot: PilotSummary | null;
  loading: boolean;
  /** The chapter-by-chapter view, in a disclosure under the chips. */
  detail?: ReactNode;
  /** This browser would start without an AI model: the primary action says so and waits. */
  noAi?: boolean;
  /** What exists is treated as the author's policy says (`options.existing`): the plan starts from it. */
  existing?: unknown;
}

/**
 * The pilot on the live page of the autopilot (docs-internal/autopilot-squads-spec.md §7.1): the panel with the six stages, the next action, and the dialogs they open (the plan, the confirmation of a stage, the
 * Director's choice). Nothing of the engine is loaded until a dialog opens. The dock and the hub lead here with `?pilot=<action>`, which opens the dialog of that action.
 */
export function PilotSection({ bookId, pilot, loading, detail, noAi = false, existing }: PilotSectionProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const noAiId = useId();
  const [dialog, setDialog] = useState<PilotDialogRequest | null>(null);

  // `?pilot=start-scripts&stage=scripting-create`: the dock or the hub asked for a dialog; it opens, and the address goes back to the plain page.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has(PILOT_PARAM) || !pilot) return;
    const asked = dialogOfSearch(location.search);
    const params = new URLSearchParams(location.search);
    params.delete(PILOT_PARAM);
    params.delete("stage");
    navigate({ pathname: location.pathname, search: params.toString() ? `?${params.toString()}` : "", hash: location.hash }, { replace: true });
    if (asked) setDialog(asked);
  }, [location.search, location.pathname, location.hash, pilot, navigate]);

  if (!pilot) return loading ? <p role="status" className="text-sm text-muted-foreground">{t("pilot.loading")}</p> : null;

  const close = () => setDialog(null);
  const stageAction = dialog?.kind === "stage" ? (pilot.next.primary.stage === dialog.stage && pilot.next.primary.id === dialog.action ? pilot.next.primary : pilot.next.secondary.find((entry) => entry.id === dialog.action) ?? { ...pilot.next.primary, id: dialog.action, stage: dialog.stage }) : null;

  return (
    <div className="space-y-3" data-pilot-section>
      <PilotPanel bookId={bookId} pilot={pilot} onPlan={() => setDialog({ kind: "plan", edit: Boolean(pilot.plan) })} detail={detail} />
      <NextActionCard bookId={bookId} pilot={pilot} onDialog={setDialog} blocked={noAi} blockedId={noAiId} />
      {noAi && (
        <p id={noAiId} className="text-sm text-muted-foreground">{t("autopilot.quick.needsAi")} <Link className="underline" to="/app/settings/ai-integrations">{t("settingsSection.aiIntegrationsTitle")}</Link></p>
      )}
      <Suspense fallback={null}>
        {dialog?.kind === "plan" && <PilotPlanDialog bookId={bookId} pilot={pilot} existing={existing} onClose={close} />}
        {dialog?.kind === "stage" && stageAction && (pilot.plan
          ? <StageDialog bookId={bookId} stage={dialog.stage} action={stageAction} pilot={pilot} onClose={close} onPlan={() => setDialog({ kind: "plan", edit: true })} />
          : <PilotPlanDialog bookId={bookId} pilot={pilot} mode="start" existing={existing} onClose={close} />)}
        {dialog?.kind === "resolve" && <ResolveProposalsDialog key={dialog.level} bookId={bookId} by="director" level={dialog.level} onClose={() => { dismissProposalsJob(bookId); close(); }} />}
      </Suspense>
    </div>
  );
}
