import { useTranslation } from "react-i18next";
import { Loader2, Plus } from "lucide-react";
import "@/i18n/design";
import "@/i18n/editorial";
import { Button } from "@/components/ui/button";
import { HostChip } from "@/components/autopilot/band/parts";
import { ResolutionJobSummary } from "@/components/autopilot/ResolutionJobSummary";
import { STUDIO_DRAFTS_ANCHOR } from "@/autopilot/editorialRound";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { cn } from "@/lib/utils";
import { studioProgress, useStudioChapterNavigation } from "@/outline/studioChapterNavigation";
import type { BookEntry } from "@/types/settings";

export interface StudioOverviewProps {
  book: BookEntry;
  /** The launcher of a new editorial run is being prepared (the room of the book read). */
  opening: boolean;
  onNewRun: () => void;
}

/** The one button of the Studio that starts a new editorial run: it opens the launcher of the runs section, and says when the room of the book is being read for it. */
export function NewEditorialRunButton({ opening, onClick, className }: { opening: boolean; onClick: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button type="button" size="lg" data-editorial-new="" className={cn("h-auto min-h-11 whitespace-normal", className)} disabled={opening} onClick={onClick}>
      {opening ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}{opening ? t("editorialRuns.section.opening") : t("editorialRuns.section.new")}
    </Button>
  );
}

/**
 * The Studio at a glance, at its top: what waits for the author among the drafts of the Synopsis and how many chapters are decided (the counts of the navigator, published by the
 * drafts), the one button that starts a new editorial run, and where the work of the book runs (this browser, or the personal server). While the book has a resolution of the
 * proposals (the Director deciding drafts, or the result the author did not close yet) its summary is here too — where it runs, how far it is, the way to stop it, what it did —
 * so that it is in sight on a phone as on a wide screen, said once.
 */
export function StudioOverview({ book, opening, onNewRun }: StudioOverviewProps) {
  const { t } = useTranslation();
  const navigation = useStudioChapterNavigation(book.id);
  const job = useProposalsResolution((store) => store.jobs[book.id]);
  const hasJob = Boolean(job && job.state !== "idle");
  const progress = studioProgress(navigation.chapters);
  const host = book.autopilotHost === "server" ? "server" : "browser";
  const chapters = t("design.studio.overview.chapters", { count: progress.toDecide });
  const drafts = t("design.studio.overview.drafts", { count: progress.drafts });
  const decided = t("design.studio.overview.decided", { decided: progress.decided, count: progress.total });
  return (
    <section aria-label={t("design.studio.overview.label")} data-studio-overview="" className="flex flex-col gap-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p data-studio-status={!navigation.published ? "loading" : progress.toDecide > 0 ? "pending" : progress.total > 0 ? "decided" : "none"} className="text-sm">
            {!navigation.published ? (
              <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("design.studio.overview.loading")}</span>
            ) : progress.toDecide > 0 ? (
              <>
                <a href={`#${STUDIO_DRAFTS_ANCHOR}`} className="font-semibold text-primary underline-offset-4 hover:underline">{t("design.studio.overview.toDecide", { chapters, drafts })}</a>
                <span className="text-muted-foreground"> · {decided}</span>
              </>
            ) : progress.total > 0 ? (
              <span className="font-medium">{t("design.studio.overview.allDecided", { count: progress.total })}</span>
            ) : (
              <span className="text-muted-foreground">{t("design.studio.overview.none")}</span>
            )}
          </p>
          {/* Where the work runs is said once: by the summary of the resolution while there is one. */}
          {!hasJob && (
            <p data-studio-host={host} className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground" title={t("design.studio.overview.hostHint")}>
              <span>{t("design.studio.overview.host")}</span>
              <HostChip host={host} />
            </p>
          )}
        </div>
        <NewEditorialRunButton opening={opening} onClick={onNewRun} className="w-full sm:w-auto sm:shrink-0" />
      </div>
      {hasJob && job && (
        <div data-studio-job={job.state} className="rounded-xl border border-primary/30 bg-primary/5 p-3">
          <ResolutionJobSummary bookId={book.id} job={job} compact />
        </div>
      )}
    </section>
  );
}
