import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, PackageX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localRuns } from "@/autopilot/localRuns";
import { reinstallAppFiles } from "@/pwa";
import { lastSaveFailure, triggerCurrentSave } from "@/store/saveStore";
import "@/i18n/pwaUpdate";

/**
 * «Reinstall the app files»: the service worker is unregistered, the caches of the app are deleted and the page loads again from the site. The confirmation says what it does not touch
 * (the books and the settings stored on this device) and what it stops (an autopilot that runs in this tab); what is being edited is saved first, and when that fails it is said,
 * and the author may go on anyway (it stays in the local working copy of the book).
 */
export function ReinstallAppFiles() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const runs = open ? localRuns().length : 0;

  const go = async (force: boolean) => {
    setWorking(true);
    if (!force && !await triggerCurrentSave()) {
      setSaveFailed(true);
      setWorking(false);
      return;
    }
    await reinstallAppFiles();
  };

  return (
    <section aria-labelledby="pwa-reinstall-title" data-pwa-reinstall className="space-y-2 rounded-2xl border p-4">
      <h2 id="pwa-reinstall-title" className="text-base font-semibold">{t("pwaUpdate.reinstall.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("pwaUpdate.reinstall.description")}</p>
      <p className="text-sm text-muted-foreground">{t("pwa.reinstallWhat")}</p>
      <Button type="button" variant="outline" onClick={() => { setSaveFailed(false); setOpen(true); }}>
        <PackageX className="mr-2 h-4 w-4" aria-hidden="true" />{t("pwa.reinstall")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!working) setOpen(next); }}>
        <DialogContent data-pwa-reinstall-dialog className="w-[calc(100vw-2rem)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("pwa.reinstall")}</DialogTitle>
            <DialogDescription>{t("pwa.reinstallWhat")}</DialogDescription>
          </DialogHeader>
          {runs > 0 && <p role="note" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">{t("pwaUpdate.reinstall.runs")}</p>}
          {saveFailed && <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">{t("pwaUpdate.reinstall.saveFailed")}{lastSaveFailure()?.message ? ` ${t("pwaUpdate.blocked.detail", { detail: lastSaveFailure()?.message })}` : ""}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={working} onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
            <Button type="button" disabled={working} onClick={() => void go(saveFailed)}>
              {working && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {working ? t("pwaUpdate.reinstall.working") : saveFailed ? t("pwaUpdate.reinstall.anyway") : t("pwaUpdate.reinstall.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
