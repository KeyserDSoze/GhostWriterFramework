import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { applyUpdateNow, reinstallAppFiles } from "@/pwa";
import { useAppUpdateStore } from "@/store/appUpdateStore";
import { triggerCurrentRepositorySync, useRepositorySyncStore } from "@/store/repositorySyncStore";
import "@/i18n/pwaUpdate";

/** The path of a file the way the page names it, never the whole address. */
const fileName = (url: string): string => { try { return new URL(url).pathname.replace(/^\/+/, ""); } catch { return url; } };

/**
 * Why the update that was asked for did not start: what is being edited could not be saved first. It says what the save said, that what is not saved stays in the working copy of the
 * book on this device, and offers to go on anyway, or to open the conflict window when the book has a repository to sync (the save may be waiting on it).
 */
export default function UpdateBlockedNoticeBody() {
  const { t } = useTranslation();
  const blocked = useAppUpdateStore((state) => state.blocked);
  const dismiss = useAppUpdateStore((state) => state.dismissPrompt);
  const canSync = useRepositorySyncStore((state) => Boolean(state.current || state.conflict));
  if (!blocked) return null;
  if (blocked.reason === "incomplete") {
    return (
      <div role="alert" data-update-blocked="incomplete" className="relative space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("pwaUpdate.blocked.incomplete")}{blocked.detail ? ` ${t("pwaUpdate.blocked.incompleteFile", { file: fileName(blocked.detail) })}` : ""} {t("pwaUpdate.blocked.incompleteHint")}</span>
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="sm" variant="outline" onClick={() => void import("@/pwaManager").then((manager) => manager.checkForUpdates({ manual: true }))}>{t("pwaUpdate.checkNow")}</Button>
          <Button size="sm" variant="outline" onClick={() => void reinstallAppFiles()}>{t("pwa.reinstall")}</Button>
        </div>
      </div>
    );
  }
  return (
    <div role="alert" data-update-blocked className="relative space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t("pwaUpdate.blocked.saveFailed")}{blocked.detail ? ` ${t("pwaUpdate.blocked.detail", { detail: blocked.detail })}` : ""} {t("pwaUpdate.blocked.hint")}</span>
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="sm" variant="outline" onClick={() => void applyUpdateNow(false, { force: true })}>{t("pwaUpdate.blocked.anyway")}</Button>
        {canSync && <Button size="sm" variant="outline" onClick={() => { dismiss(); void triggerCurrentRepositorySync(); }}>{t("pwaUpdate.blocked.openConflict")}</Button>}
      </div>
    </div>
  );
}
