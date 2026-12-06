import { Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertCircle, AlertTriangle, BookOpen, CheckCircle2, CircleStop, Clapperboard, ListChecks, Loader2, RefreshCcw, X } from "lucide-react";
import type { ResolveProposalsStatus } from "narrarium-engine";
import { dismissProposalsJob, resolutionJobProgress, resolutionOutcomeCounts, studioHref, targetText, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { resolutionTruth } from "@/autopilot/resolutionTruth";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { Button } from "@/components/ui/button";
import { HostChip, ProgressBar } from "@/components/autopilot/band/parts";
import "@/i18n/directorHost";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { cn } from "@/lib/utils";

// The dialog with every draft of the job is a chunk of its own: nothing of it is loaded until the author asks for the details.
const JobProblemNotice = lazy(withAutopilotTranslations(() => import("@/components/autopilot/JobProblemNotice").then((module) => ({ default: module.JobProblemNotice }))));
const ResolveProposalsDialog = lazy(withAutopilotTranslations(() => import("@/components/autopilot/ResolveProposalsDialog").then((module) => ({ default: module.ResolveProposalsDialog }))));

/** A finger needs 44 px: the buttons of the summary are that tall on a touch screen. */
const TARGET = "[@media(pointer:coarse)]:h-11";

export interface ResolutionJobSummaryProps {
  bookId: string;
  /** The job to say; absent: the one of the book (`useProposalsResolution`). */
  job?: ResolveProposalsStatus;
  /** Offer the way to the Studio, where the drafts are. */
  studioLink?: boolean;
  /** The small form, for the mini-player and the side of a page. */
  compact?: boolean;
}

/**
 * «The Director decides the drafts»: the one summary of a resolution of the proposals, wherever it is shown (the Autopilot page, the mini-player, the dialog that starts it,
 * the Studio). What it is, where it runs (this browser or the personal server, in words), how far it is (the drafts decided of those it judges, and the one it is on), how the
 * Director decides (it recommends, or it adopts what the author preapproved), the older drafts set aside in favour of the newest of their entry, and the way to stop it, which
 * keeps what is already decided. Once it ended: what it did, and the way to close it. Nothing when the book has no job.
 */
export function ResolutionJobSummary({ bookId, job: given, studioLink = false, compact = false }: ResolutionJobSummaryProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const stopHintId = useId();
  const stored = useProposalsResolution((store) => store.jobs[bookId]);
  const delivery = useProposalsResolution((store) => store.deliveries[bookId]);
  const job = given ?? stored;
  const { commands } = useAutopilotActions(bookId);
  const [stopping, setStopping] = useState(false);
  const running = job?.state === "running";
  const closeRef = useRef<HTMLButtonElement>(null);
  /** The author was in the summary (on «Stop», most often) when the job ended: the focus goes on to «Close», not to the page. */
  const focusedInside = useRef(false);
  useEffect(() => {
    if (running) return;
    setStopping(false);
    if (focusedInside.current && (!document.activeElement || document.activeElement === document.body)) closeRef.current?.focus();
  }, [running]);
  if (!job || job.state === "idle") return null;

  const host = job.host === "server" ? "server" : "browser";
  const progress = resolutionJobProgress(job);
  const counts = resolutionOutcomeCounts(job);
  const superseded = job.result?.superseded?.length ?? 0;
  const ended = !running;
  const truth = ended && progress.total > 0 ? resolutionTruth(job, delivery) : null;
  const stop = async () => {
    // Still a button while it stops (`aria-disabled`): the focus stays where the author put it.
    if (stopping) return;
    setStopping(true);
    if (!(await commands.cancelResolveProposals())) setStopping(false);
  };

  const title = running ? t("autopilot.resolve.job.title") : job.state === "done" ? t("autopilot.resolve.job.titleDone") : job.state === "cancelled" ? t("autopilot.resolve.job.titleCancelled") : t("autopilot.resolve.job.titleFailed");
  const Icon = running ? Loader2 : job.state === "done" ? CheckCircle2 : job.state === "failed" ? AlertCircle : CircleStop;
  const status = running
    ? stopping
      ? t("autopilot.resolve.job.stopping")
      : progress.index && progress.total
        ? progress.current
          ? t("autopilot.resolve.job.workingOn", { index: progress.index, total: progress.total, target: targetText(progress.current.target, t) })
          : t("autopilot.resolve.job.working", { index: progress.index, total: progress.total })
        : t("autopilot.resolve.job.starting")
    : job.state === "done"
      ? progress.total ? t("autopilot.resolve.job.finished", { done: progress.done, total: progress.total }) : t("autopilot.resolve.dialog.none")
      : job.state === "cancelled"
        ? t("autopilot.resolve.job.stopped", { done: progress.done, total: progress.total })
        : t("autopilot.resolve.job.failed", { error: job.error ?? "" });

  return (
    <section
      aria-labelledby={titleId}
      data-resolution-summary
      data-state={job.state}
      data-host={host}
      className={cn("min-w-0 space-y-2", compact ? "text-xs" : "text-sm")}
      onFocus={() => { focusedInside.current = true; }}
      onBlur={(event) => { if (event.relatedTarget) focusedInside.current = false; }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* Not a heading: the summary is shown under headings of every level (a page, a dialog, the mini-player); the region it names is what a reader finds. */}
        <p id={titleId} className={cn("flex min-w-0 items-center gap-1.5 font-semibold", compact ? "text-sm" : "text-base")}>
          <Clapperboard className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 break-words">{title}</span>
        </p>
        <span className="inline-flex min-w-0 items-center gap-1" data-resolution-host={host}>
          <span className="sr-only">{t("autopilot.resolve.job.where")}</span>
          <HostChip host={host} />
        </span>
      </div>
      {/* One polite voice: it changes at each draft, and when the job ends. */}
      <p role="status" aria-live="polite" data-resolution-status className={cn("flex min-w-0 items-start gap-1.5", job.state === "failed" ? "text-red-700 dark:text-red-300" : "font-medium")}>
        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", running && "motion-safe:animate-spin")} aria-hidden="true" />
        <span className="min-w-0 break-words">{status}</span>
      </p>
      {progress.total > 0 && (
        <ProgressBar
          label={t("autopilot.resolve.job.progressLabel")}
          now={progress.done}
          max={progress.total}
          valueText={t("autopilot.resolve.job.progressValue", { done: progress.done, total: progress.total })}
          text={t("autopilot.resolve.job.progressValue", { done: progress.done, total: progress.total })}
          thin={compact}
        />
      )}
      {job.adoptMode && <p className="text-xs text-muted-foreground" data-resolution-mode={job.adoptMode}>{t(`autopilot.resolve.job.mode.${job.adoptMode}`)}</p>}
      {superseded > 0 && <p className="text-xs text-muted-foreground" data-resolution-superseded={superseded}>{t("autopilot.resolve.job.superseded", { count: superseded })}</p>}
      {ended && progress.total > 0 && <p className="text-xs" data-resolution-outcomes>{t(truth && truth.where === "server" && truth.applied > 0 && truth.here !== "yes" ? "autopilot.resolve.job.outcomesServer" : "autopilot.resolve.job.outcomes", counts)}</p>}
      {truth && <ResolutionTruthLines bookId={bookId} job={job} />}
      {running && !compact && <p className="text-xs text-muted-foreground" data-resolution-where-hint>{t(host === "server" ? "autopilot.resolve.job.serverRuns" : "autopilot.resolve.job.keepOpen")}</p>}
      {running && <p id={stopHintId} className="text-xs text-muted-foreground">{t("autopilot.resolve.job.stopHint")}</p>}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {running && (
          <Button type="button" size="sm" variant="outline" className={cn(TARGET, stopping && "opacity-60")} aria-disabled={stopping || undefined} aria-describedby={stopHintId} data-resolution-stop onClick={() => void stop()}>
            {stopping ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <CircleStop aria-hidden="true" />}
            {stopping ? t("autopilot.resolve.job.stopping") : t("autopilot.resolve.job.stop")}
          </Button>
        )}
        {studioLink && (
          <Button asChild size="sm" variant="outline" className={TARGET}>
            <Link to={studioHref(bookId)}><BookOpen aria-hidden="true" />{t("autopilot.resolve.job.studio")}</Link>
          </Button>
        )}
        {ended && (
          <Button ref={closeRef} type="button" size="sm" variant="ghost" className={TARGET} data-resolution-dismiss onClick={() => dismissProposalsJob(bookId)}>
            <X aria-hidden="true" />{t("autopilot.resolve.job.close")}
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * What a finished job did to the book, place by place (see `resolutionTruth`): the choices applied are said as applied only where they are — «in the book you see» —, and as «applied on the server, not
 * in this browser yet» when they are not, with why and the way out right here (the sync again, or the conflict with GitHub settled on the spot, after which the choices are brought by themselves);
 * whether they were published to GitHub; and whether the book went back where it was.
 */
export function ResolutionTruthLines({ bookId, job }: { bookId: string; job: ResolveProposalsStatus }) {
  const { t } = useTranslation();
  const delivery = useProposalsResolution((store) => store.deliveries[bookId]);
  const { commands } = useAutopilotActions(bookId);
  const truth = resolutionTruth(job, delivery);
  const onSync = () => void commands.deliverResolution();
  const host = (side: "browser" | "server") => t(`directorHost.host.${side}`);
  const line = (key: string, options?: Record<string, unknown>) => t(`autopilot.resolve.truth.${key}`, options);
  const syncing = truth.here === "syncing";
  return (
    <div className="space-y-1.5" data-resolution-truth="" data-truth-here={truth.here} data-truth-github={truth.github}>
      {truth.applied > 0 && (
        <p aria-live="polite" data-resolution-applied={truth.here} className={cn("flex items-start gap-1.5 text-xs font-medium", truth.here === "no" && "text-amber-800 dark:text-amber-300")}>
          {syncing ? <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : truth.here === "no" ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>{line(truth.here === "yes" ? (truth.where === "server" ? "appliedHere" : "appliedHereBrowser") : syncing ? "appliedSyncing" : "appliedBehind", { count: truth.applied })}</span>
        </p>
      )}
      {truth.here === "no" && (
        <div className="space-y-1.5" data-resolution-behind="">
          <p>{line("safe")}</p>
          {truth.syncError && <p className="break-words">{line("failedWhy", { message: truth.syncError })}</p>}
          {truth.missing > 0 && !truth.syncError && <p>{line("missing", { count: truth.missing })}</p>}
          {truth.action === "sync" && (
            <Button type="button" size="sm" variant="outline" className={TARGET} data-resolution-sync onClick={onSync}>
              <RefreshCcw aria-hidden="true" />{line("retry")}
            </Button>
          )}
          {truth.action === "conflict" && (
            <Suspense fallback={null}>
              <JobProblemNotice bookId={bookId} problem={{ kind: "github-conflict", files: truth.conflictFiles }} next={line("conflictNext")} onResolved={onSync} />
            </Suspense>
          )}
        </div>
      )}
      {truth.github === "published" && <p data-resolution-github="published">{line("github.published")}</p>}
      {truth.github === "failed" && <p data-resolution-github="failed" className="break-words">{line(truth.where === "server" ? "github.failedServer" : "github.failedBrowser", { error: truth.githubError ?? "" })}</p>}
      {truth.returned && <p data-resolution-returned={truth.returned.ok ? "ok" : "failed"} className="break-words">{truth.returned.ok ? line("returned.ok", { host: host(truth.returned.to) }) : line("returned.failed", { host: host(truth.returned.to === "server" ? "browser" : "server"), message: truth.returned.message ?? "" })}</p>}
    </div>
  );
}

/**
 * The card of the Autopilot page for a resolution of the proposals: there whenever the book has one (it goes on, or it ended and the author did not close it), whatever the
 * autopilot is doing, with its summary and the way to the dialog that lists every draft. When the page opens it asks the personal server for a job it may have (one started from
 * the Studio or from another device).
 */
export function ResolutionJobCard({ bookId }: { bookId: string }) {
  const { t } = useTranslation();
  const job = useProposalsResolution((store) => store.jobs[bookId]);
  const { commands } = useAutopilotActions(bookId);
  const [details, setDetails] = useState(false);
  const read = useRef(commands.readResolveProposals);
  read.current = commands.readResolveProposals;
  useEffect(() => {
    void read.current();
  }, [bookId]);
  if (!job || job.state === "idle") return null;
  const close = () => {
    // The result of a job that ended goes once the author has seen it; a job that goes on stays.
    dismissProposalsJob(bookId);
    setDetails(false);
  };
  return (
    <div data-resolution-job className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <ResolutionJobSummary bookId={bookId} job={job} studioLink />
      <Button type="button" size="sm" variant="outline" className={TARGET} aria-haspopup="dialog" data-resolution-details onClick={() => setDetails(true)}>
        <ListChecks aria-hidden="true" />{t("autopilot.resolve.job.details")}
      </Button>
      {details && (
        <Suspense fallback={null}>
          <ResolveProposalsDialog bookId={bookId} by={job.by ?? "director"} onClose={close} />
        </Suspense>
      )}
    </div>
  );
}
