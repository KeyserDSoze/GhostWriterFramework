import "@/i18n/repositoryConflicts";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { RecoverySnapshot } from "@/repository/recoveryRun";
import { RecoveryDetails, RecoveryFailureNote, RecoverySteps } from "@/components/repository/RecoveryProgressPanel";

/** «Last sync details», opened from the pill's menu: the steps of the last recovery of this session as they ended, why it stopped if it did, and its technical log. */
export function RecoveryDetailsDialog({ snapshot, label, onClose }: { snapshot: RecoverySnapshot | null; label: string; onClose: () => void }) {
  const { t } = useTranslation();
  const uid = useId();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent data-recovery-details-dialog className="flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 sm:rounded-lg">
        <DialogHeader className="shrink-0 border-b px-4 py-3 text-left sm:px-6">
          <DialogTitle className="break-words leading-snug">{t("repositoryConflicts.detailsTitle")}</DialogTitle>
          <DialogDescription className="break-all text-xs">{label}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {snapshot ? (
            <>
              <RecoverySteps view={snapshot.view} headingId={`${uid}-steps`} />
              {snapshot.view.failure && <RecoveryFailureNote view={snapshot.view} />}
              <RecoveryDetails snapshot={snapshot} label={label} open />
            </>
          ) : <p className="text-sm text-muted-foreground">{t("repositoryConflicts.details.none")}</p>}
        </div>
        <div className="shrink-0 border-t px-4 py-3 sm:px-6"><div className="flex justify-end"><Button type="button" className="min-h-11" onClick={onClose}>{t("repositoryConflicts.details.close")}</Button></div></div>
      </DialogContent>
    </Dialog>
  );
}
