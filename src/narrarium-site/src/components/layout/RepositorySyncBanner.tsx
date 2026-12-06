import { AlertTriangle, Github, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { sameRepositorySyncTarget, triggerCurrentRepositorySync, useRepositorySyncStore } from "@/store/repositorySyncStore";
import { useBranchSyncStore } from "@/branches/syncStore";
import "@/i18n/localFirst";

/** A persistent, derived view of the shell's one live repository registration. No second sync state is stored here. */
export function RepositorySyncBanner() {
  const { t } = useTranslation();
  const current = useRepositorySyncStore((state) => state.current);
  const conflict = useRepositorySyncStore((state) => state.conflict);
  const branchOutcome = useBranchSyncStore((state) => current?.target ? state.books[current.target.bookId]?.branches[current.target.branch]?.outcome : undefined);
  if (!current?.target) return null;

  const matchingConflict = conflict && sameRepositorySyncTarget(conflict.target, current.target) ? conflict : null;
  if (matchingConflict) {
    return (
      <div data-repository-sync-banner="conflict" role="alert" className="shrink-0 border-b border-amber-500/50 bg-amber-500/15 px-3 py-2 text-sm text-amber-950 dark:text-amber-100">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-[12rem] flex-1 break-words font-medium">{t("repoStatus.conflictBanner", { count: matchingConflict.error.conflicts.length })}</p>
          <Button className="min-h-11" size="sm" variant="outline" onClick={() => window.dispatchEvent(new Event("narrarium:open-repository-conflicts"))}>{t("repoStatus.openConflictResolver")}</Button>
        </div>
      </div>
    );
  }

  if (branchOutcome === "diverged") {
    return (
      <div data-repository-sync-banner="diverged" role="alert" className="shrink-0 border-b border-amber-500/50 bg-amber-500/15 px-3 py-2 text-sm text-amber-950 dark:text-amber-100">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-[12rem] flex-1 break-words font-medium">{t("localFirst.divergedBanner")}</p>
          <Button className="min-h-11" size="sm" variant="outline" disabled={current.busy || current.availability !== "ready"} onClick={() => void triggerCurrentRepositorySync()}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("repoStatus.sync")}</Button>
        </div>
      </div>
    );
  }

  if (current.statusError) {
    return (
      <div data-repository-sync-banner="status-error" role="alert" className="shrink-0 border-b border-red-500/40 bg-red-500/10 px-3 py-2 text-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-[12rem] flex-1 break-words">{t("localFirst.repositoryStatusReadFailed")}</p>
          <Button className="min-h-11" size="sm" variant="outline" disabled={current.busy} onClick={() => void triggerCurrentRepositorySync()}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("localFirst.retrySync")}</Button>
        </div>
      </div>
    );
  }

  if (current.availability !== "offline" && current.availability !== "no-credential") return null;
  const count = Math.max(0, current.localChanges ?? 0);
  return (
    <div data-repository-sync-banner={current.availability} role="alert" className="shrink-0 border-b border-amber-500/50 bg-amber-500/15 px-3 py-2 text-sm text-amber-950 dark:text-amber-100">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="min-w-[12rem] flex-1 break-words font-medium">{t(current.availability === "no-credential" ? "localFirst.disconnectedBannerNoCredential" : "localFirst.disconnectedBannerOffline", { count })}</p>
        {current.availability === "no-credential" ? (
          <Button asChild className="min-h-11" size="sm" variant="outline"><Link to="/app/settings/github"><Github className="h-4 w-4" aria-hidden="true" />{t("localFirst.connectGitHub")}</Link></Button>
        ) : (
          <Button className="min-h-11" size="sm" variant="outline" disabled><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("localFirst.waitForConnection")}</Button>
        )}
      </div>
    </div>
  );
}
