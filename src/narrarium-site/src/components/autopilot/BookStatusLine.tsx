import "@/i18n/bookStatus";
import { Suspense, lazy, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Laptop, Loader2, RefreshCcw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { bookStatus, type BookNeeds } from "@/autopilot/bookStatus";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { useSettingsStore } from "@/store/settingsStore";
import { cn } from "@/lib/utils";

// Settling conflicts is a chunk of its own: nothing of it is loaded until the author asks for it.
const JobProblemNotice = lazy(withAutopilotTranslations(() => import("@/components/autopilot/JobProblemNotice").then((module) => ({ default: module.JobProblemNotice }))));

const TARGET = "[@media(pointer:coarse)]:min-h-11";

/**
 * The one status of a book, on one line: where it lives (this browser or the personal server), what works on it now (nothing, the autopilot, the Director, a move), what waits to be synced and
 * where, and what needs the author — with the way to do it right next to it (the conflicts are chosen here, or the sync is asked again). Shared by the Autopilot page, the mini-player and the
 * Studio's overview, which read the same facts (`bookStatus`), so that they never tell the author different stories.
 */
export function BookStatusLine({ bookId, compact = false, host: given, className }: { bookId: string; compact?: boolean; host?: "browser" | "server"; className?: string }) {
  const { t } = useTranslation();
  const view = useBookAutopilotView(bookId);
  const control = useAutopilotControl(bookId);
  const { commands, busy } = useAutopilotActions(bookId);
  const stored = useSettingsStore((store) => (store.settings.books.find((book) => book.id === bookId)?.autopilotHost === "server" ? "server" : "browser"));
  const host = given ?? stored;
  const job = useProposalsResolution((store) => store.jobs[bookId]);
  const delivery = useProposalsResolution((store) => store.deliveries[bookId]);
  const [open, setOpen] = useState(false);
  const status = bookStatus({ host, running: control.running, operation: view.operation, handover: view.handover ?? null, server: view.server, sync: view.sync, job, delivery });
  const { needs } = status;
  const working = status.works !== "idle";
  const waitingText = status.waiting.length ? status.waiting.map((item) => t(`bookStatus.waiting.${item.kind}.${item.state}`)).join("; ") : t("bookStatus.waiting.none");

  const needsText = (item: BookNeeds): string => {
    if (item.kind === "github-conflict") return item.files ? t("bookStatus.needs.githubConflict", { count: item.files }) : t("bookStatus.needs.githubConflictUnknown");
    if (item.kind === "file-conflicts") return t("bookStatus.needs.fileConflicts", { count: item.count });
    return t("bookStatus.needs.notInBrowser");
  };
  const settled = () => {
    setOpen(false);
    if (delivery?.phase === "behind") void commands.deliverResolution();
  };

  return (
    <section aria-label={t("bookStatus.label")} data-book-status="" data-lives={status.lives} data-works={status.works} data-needs={needs?.kind ?? "none"} className={cn("space-y-1.5 rounded-lg border border-layer bg-card/60 p-2 text-xs", className)}>
      <div className={cn("flex flex-wrap gap-x-4 gap-y-1", compact && "gap-x-3")}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-muted-foreground">{t("bookStatus.lives.label")}</span>
          <span className="flex min-w-0 items-center gap-1 font-medium">{status.lives === "server" ? <Server className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}{t(`bookStatus.lives.${status.lives}`)}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5" aria-live="polite">
          <span className="text-muted-foreground">{t("bookStatus.works.label")}</span>
          <span className="flex min-w-0 items-center gap-1 font-medium">{working && <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />}{t(`bookStatus.works.${status.works}`)}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-muted-foreground">{t("bookStatus.waiting.label")}</span>
          <span className="min-w-0 break-words font-medium" data-book-status-waiting={status.waiting.map((item) => `${item.kind}:${item.state}`).join(",")}>{waitingText}</span>
        </div>
      </div>
      {needs && (
        <div role="status" className="space-y-1.5 rounded-md bg-amber-500/10 p-2" data-book-status-needs={needs.kind}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <span className="font-medium">{t("bookStatus.needs.label")}:</span>
            <span className="min-w-0 break-words">{needsText(needs)}</span>
            {needs.kind === "not-in-browser" ? (
              <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy !== null} onClick={() => void commands.deliverResolution()}><RefreshCcw aria-hidden="true" />{t("bookStatus.sync")}</Button>
            ) : (
              <Button type="button" size="sm" variant="outline" className={TARGET} aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? t("bookStatus.hide") : t("bookStatus.resolve")}</Button>
            )}
          </p>
          {open && needs.kind !== "not-in-browser" && (
            <Suspense fallback={null}>
              <JobProblemNotice bookId={bookId} problem={needs.kind === "github-conflict" ? { kind: "github-conflict", files: needs.files } : { kind: "file-conflicts", paths: view.sync?.conflicts ?? [] }} next={t("bookStatus.next")} onResolved={settled} />
            </Suspense>
          )}
        </div>
      )}
    </section>
  );
}
