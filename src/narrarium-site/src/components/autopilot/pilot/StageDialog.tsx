import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Play } from "lucide-react";
import { preparePilotRuns, type PilotAction, type PilotStageId, type PilotSummary } from "narrarium-engine";
import "@/i18n/pilot";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StageRound } from "@/components/autopilot/pilot/StageRound";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { pilotText } from "@/autopilot/pilotModel";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSettingsStore } from "@/store/settingsStore";

const TARGET = "[@media(pointer:coarse)]:h-11";

export interface StageDialogProps {
  bookId: string;
  stage: PilotStageId;
  action: PilotAction;
  pilot: PilotSummary;
  onClose: () => void;
  /** The plan cannot start the stage without the author's consent: the dialog says so and leads to the plan. */
  onPlan: () => void;
}

/** A selection the autopilot still has to carry out (stages left, or one in progress): resuming is the way to go on; with none, a start prepares one from the plan. */
function selectionPending(selection: { stage?: string; next: readonly string[] } | undefined | null): boolean {
  return Boolean(selection && (selection.stage || selection.next.length));
}

/**
 * The confirmation of one stage (docs-internal/autopilot-squads-spec.md §8, the two-click flows): the round of the stage in words with its squad (the selector changes it for this stage), the estimate against the budget,
 * and Start. A pilot that is stopped at the end of a stage is resumed; one with nothing left to carry out is prepared again from its plan (the stages that are on and not done) and started.
 */
export function StageDialog({ bookId, stage, action, pilot, onClose, onPlan }: StageDialogProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const plan = pilot.plan;
  const { commands, busy } = useAutopilotActions(bookId);
  const view = useBookAutopilotView(bookId);
  const book = useSettingsStore((store) => store.settings.books.find((entry) => entry.id === bookId));
  const { branch } = useWorkingBranch(bookId);
  const { roster } = useSquadRoster(bookId);
  const squadsState = useSquads(bookId);
  const [squad, setSquad] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [working, setWorking] = useState(false);
  const progress = pilot.progress[stage];
  const used = squad ?? plan?.stages[stage]?.squad ?? null;
  const units = useMemo(() => Math.max(1, progress.total - progress.done), [progress.total, progress.done]);
  const pending = selectionPending(view.snapshot?.state?.editorial?.selection);

  const start = async () => {
    if (!plan || !book) return;
    setWorking(true);
    setError(null);
    setNeedsConsent(false);
    try {
      const runtime = await loadAutopilotRuntime();
      let current = plan;
      if (squad && squad !== plan.stages[stage].squad) {
        const result = await runtime.updatePilot(bookId, { stages: { [stage]: { squad } } });
        if (result.problems.length) {
          setError(result.problems.map((problem) => problem.message).join(" "));
          return;
        }
        current = result.plan;
      }
      if (pending) {
        if (await commands.resume()) onClose();
        return;
      }
      if (!branch || !roster) return;
      const prepared = await preparePilotRuns(createBrowserBookStore(book, branch), { ...current, roster }, { now: new Date(), squads: squadsState.loaded?.squads });
      if (prepared.problems.length) {
        setError(prepared.problems.join(" "));
        return;
      }
      if (prepared.needsConsent && !current.directorMayApprove) {
        setNeedsConsent(true);
        return;
      }
      await runtime.start(bookId, { options: prepared.options, editorial: { runs: [], purpose: "campaign", selection: prepared.selection } });
      onClose();
    } catch (cause) {
      setError(t("pilot.plan.startRefused", { detail: cause instanceof Error ? cause.message : String(cause) }));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent hideCloseButton data-pilot-stage-dialog={stage} className="max-h-[100dvh] max-w-xl overflow-y-auto max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none">
        <DialogHeader>
          <DialogTitle>{pilotText(action.label, language)}</DialogTitle>
          <DialogDescription>{pilotText(action.hint, language)}</DialogDescription>
        </DialogHeader>
        <StageRound bookId={bookId} stage={stage} squadId={used} units={units} {...(plan ? { onSquad: setSquad, ...(progress.state === "working" ? { note: t("pilot.squad.fromNextUnit") } : {}) } : {})} {...(squadsState.loaded ? { squads: squadsState.loaded.squads } : {})} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {needsConsent && (
          <p role="alert" data-pilot-consent-missing="" className="text-sm text-amber-900 dark:text-amber-200">
            {t("pilot.consentNeeded")} <button type="button" className="font-medium underline underline-offset-4" onClick={onPlan}>{t("pilot.card.changePlan")}</button>
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className={TARGET} onClick={onClose}>{t("pilot.plan.cancel")}</Button>
          <Button type="button" className={TARGET} data-pilot-start="" disabled={working || busy !== null || !plan} onClick={() => void start()}>
            {working ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("pilot.plan.start")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default StageDialog;
