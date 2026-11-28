import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import "@/i18n/accountSyncStatus";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { accountServiceName } from "@/account/syncFailure";
import type { AccountSyncBackendKind } from "@/account/types";

/**
 * Asks before the copy of a service that does not match its checksum is replaced with the data of this device. Nothing is written until the person
 * confirms; closing the dialog leaves everything as it is.
 */
export function RepairReplicaDialog({ backend, onConfirm, onClose }: { backend: AccountSyncBackendKind | null; onConfirm: (backend: AccountSyncBackendKind) => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const [working, setWorking] = useState(false);
  const service = backend ? accountServiceName(backend) : "";

  async function confirm() {
    if (!backend) return;
    setWorking(true);
    try { await onConfirm(backend); }
    finally { setWorking(false); }
  }

  return (
    <Dialog open={Boolean(backend)} onOpenChange={(open) => { if (!open && !working) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("accountSyncStatus.damaged.confirmTitle", { service })}</DialogTitle>
          <DialogDescription>{t("accountSyncStatus.damaged.confirmBody", { service })}</DialogDescription>
        </DialogHeader>
        {backend === "github" && <p className="text-sm text-muted-foreground">{t("accountSyncStatus.damaged.confirmGitHub")}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={working}>{t("accountSyncStatus.damaged.cancel")}</Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={working}>
            {working && <Loader2 aria-hidden="true" className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" />}
            {working ? t("accountSyncStatus.damaged.repairing") : t("accountSyncStatus.damaged.confirmAction")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
