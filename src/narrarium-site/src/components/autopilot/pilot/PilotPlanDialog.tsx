import { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PilotSummary } from "narrarium-engine";
import "@/i18n/pilot";

const PilotPlanEditor = lazy(() => import("@/components/autopilot/pilot/PilotPlanEditor"));

export interface PilotPlanDialogProps {
  bookId: string;
  pilot: PilotSummary | null;
  /** `edit` (the pilot has a plan: changed through `updatePilot`) or `start` (a plan to make and start). Default: by whether the pilot has a plan. */
  mode?: "start" | "edit";
  preset?: { units: number[]; families: Array<"design" | "scripting" | "writing"> };
  existing?: unknown;
  onClose: () => void;
}

/**
 * The plan dialog (docs-internal/autopilot-squads-spec.md §8): the same form to make a plan and start it, and to edit it while it is stopped or running (a finished stage is shown locked; the running stage says «from
 * the next chapter»). A full-screen sheet on a phone. The form is a chunk of its own: nothing of it loads until the dialog opens.
 */
export function PilotPlanDialog({ bookId, pilot, mode, preset, existing, onClose }: PilotPlanDialogProps) {
  const { t } = useTranslation();
  const resolved = mode ?? (pilot?.plan ? "edit" : "start");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent hideCloseButton data-pilot-plan-dialog={resolved} className="max-h-[100dvh] max-w-3xl overflow-y-auto max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:p-4">
        <DialogHeader>
          <DialogTitle>{t(resolved === "edit" ? "pilot.plan.titleEdit" : "pilot.plan.titleStart")}</DialogTitle>
          <DialogDescription>{t(resolved === "edit" ? "pilot.plan.descriptionEdit" : "pilot.plan.descriptionStart")}</DialogDescription>
        </DialogHeader>
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{t("pilot.loading")}</p>}>
          <PilotPlanEditor bookId={bookId} mode={resolved} pilot={pilot} onDone={() => onClose()} onCancel={onClose} {...(preset ? { preset } : {})} existing={existing} />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}

export default PilotPlanDialog;
