import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SagaVolume } from "@/saga/sagaView";

export interface SagaRemoveDialogProps {
  /** The volume to take out of the saga; `null` closes the dialog. */
  volume: SagaVolume | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Asks before a volume leaves the saga, and says what stays: the book's repository and every file of it. */
export function SagaRemoveDialog({ volume, busy, onOpenChange, onConfirm }: SagaRemoveDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open={Boolean(volume)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("saga.page.remover.title", { title: volume?.entry.title ?? "" })}</DialogTitle>
          <DialogDescription>{t("saga.page.remover.body")}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" className="[@media(pointer:coarse)]:h-11" disabled={busy}>{t("saga.page.remover.cancel")}</Button>
          </DialogClose>
          <Button type="button" variant="destructive" className="[@media(pointer:coarse)]:h-11" disabled={busy} onClick={onConfirm}>
            {busy && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
            {t("saga.page.remover.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
