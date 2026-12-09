import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, Check, Clapperboard, Equal, GitMerge, Hand, Loader2, Play } from "lucide-react";
import type { SynopsisResolveBy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RESOLVE_BY, RESOLVE_KEY, resolvedRow, studioHref, useProposalsResolution, type ResolvedRow } from "@/autopilot/proposalsResolution";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { DirectorHostChoice } from "@/components/autopilot/DirectorHostChoice";
import { useDirectorStart } from "@/autopilot/useDirectorStart";
import { ResolutionJobSummary, ResolutionTruthLines } from "@/components/autopilot/ResolutionJobSummary";
import { ResolutionProgressPanel } from "@/components/autopilot/ResolutionProgressPanel";
import { cn } from "@/lib/utils";

const OUTCOME_STYLE: Record<ResolvedRow["outcome"], { icon: typeof Check; tone: string }> = {
  used: { icon: Check, tone: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" },
  kept: { icon: Equal, tone: "bg-sky-500/15 text-sky-800 dark:text-sky-300" },
  merged: { icon: GitMerge, tone: "bg-violet-500/15 text-violet-800 dark:text-violet-300" },
  left: { icon: Hand, tone: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
};

/** The size of the targets of the dialog: a finger needs 44 px (the buttons of a dialog are bigger than the ones of a bar). */
const TARGET = "[@media(pointer:coarse)]:h-11";

/**
 * «Resolve with the Director» and «Resolve with Director and Brainstormer»: what the Director does with the drafts of the Synopsis that wait for a choice, what it never does, where it
 * will run (this browser, which must stay open, or the personal server), that of the drafts of one chapter only the newest is judged, the choice «for all the next ones», and then the
 * summary of the job (where it is, and the way to stop it) with the drafts it goes through, and what it decided (a list, one row for each draft). The job lives in the book
 * (`useProposalsResolution`), not in the dialog: closing it never stops the work, and opening it again shows where the job is now (for the personal server it asks the server when
 * it opens). The result stays until it is closed.
 */
export function ResolveProposalsDialog({ bookId, by: asked, level = "design", onClose }: { bookId: string; by: SynopsisResolveBy; /** What is decided: the drafts of the Synopsis (the default), the Scripts' proposals or the prose. Only the design has the second way: the Director and the Brainstormer. */ level?: "design" | "scripting" | "writing"; onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const job = useProposalsResolution((store) => store.jobs[bookId]);
  const { commands } = useAutopilotActions(bookId);
  const control = useAutopilotControl(bookId);
  const where = useDirectorStart(bookId);
  const [rest, setRest] = useState(false);
  const [preapproved, setPreapproved] = useState(false);
  const starting = where.starting;
  const [chosen, setChosen] = useState<SynopsisResolveBy>(asked);
  const by = job?.by ?? chosen;
  const key = RESOLVE_KEY[by];
  const running = job?.state === "running";
  const canResume = control.status === "paused" && !control.running;
  const read = useRef(commands.readResolveProposals);
  read.current = commands.readResolveProposals;

  // What the server says of the job now: the dialog is opened again on a job that went on while it was closed.
  useEffect(() => {
    void read.current();
  }, [bookId]);

  async function start() {
    await where.start({ ...(level !== "design" ? { level } : {}), by, adoptMode: preapproved ? "preapproved" : "review", ...(rest ? { rest: true } : {}) });
  }

  async function resume() {
    // Never by itself: the author asks, and the dialog goes (the autopilot's own page says what it does).
    if (await commands.resume()) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent hideCloseButton className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Clapperboard className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t("autopilot.resolve.live.title")}</DialogTitle>
          <DialogDescription>{!job || job.state === "idle" ? t(level === "design" ? `autopilot.resolve.dialog.does.${key}` : `autopilot.resolve.dialog.level.${level}.does`) : running ? t("autopilot.resolve.dialog.following") : t("autopilot.resolve.dialog.ended")}</DialogDescription>
        </DialogHeader>

        {!job || job.state === "idle" ? (
          <div className="space-y-4">
            {level === "design" && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t("autopilot.resolve.dialog.by")}</legend>
                {RESOLVE_BY.map((option) => (
                  <label key={option} className={cn("flex min-h-6 cursor-pointer items-center gap-2 text-sm", "[@media(pointer:coarse)]:min-h-11")}>
                    <input type="radio" name={`${id}-by`} value={option} checked={chosen === option} disabled={starting} onChange={() => setChosen(option)} className="h-4 w-4 [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" />
                    {t(`autopilot.resolve.${option === "director" ? "byDirector" : "byDirectorBrainstormer"}`)}
                  </label>
                ))}
              </fieldset>
            )}
            <p className="text-sm">{t(level === "design" ? "autopilot.resolve.dialog.never" : "autopilot.resolve.dialog.level.never")}</p>
            {level === "design" && <p className="text-sm" data-resolve-newest>{t("autopilot.resolve.dialog.newest")}</p>}
            <div data-resolve-where={where.choice}>
              <DirectorHostChoice bookId={bookId} where={where} />
            </div>
            <div className="space-y-1 rounded-md border p-3">
              <label htmlFor={`${id}-preapproved`} className={cn("flex min-h-6 cursor-pointer items-start gap-2 text-sm font-medium", "[@media(pointer:coarse)]:min-h-11")}>
                <input id={`${id}-preapproved`} type="checkbox" checked={preapproved} disabled={starting} aria-describedby={`${id}-preapproved-help`} onChange={(event) => setPreapproved(event.target.checked)} className="mt-0.5 h-4 w-4 [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" />
                <span>{t("autopilot.resolve.dialog.preapproved")}</span>
              </label>
              <p id={`${id}-preapproved-help`} className="pl-6 text-xs text-muted-foreground [@media(pointer:coarse)]:pl-7">{t(preapproved ? "autopilot.resolve.dialog.preapprovedWarning" : "autopilot.resolve.dialog.reviewHelp")}</p>
            </div>
            <div className="space-y-1">
              <label htmlFor={`${id}-rest`} className={cn("flex min-h-6 cursor-pointer items-start gap-2 text-sm font-medium", "[@media(pointer:coarse)]:min-h-11")}>
                <input id={`${id}-rest`} type="checkbox" checked={rest} disabled={starting} aria-describedby={`${id}-rest-help`} onChange={(event) => setRest(event.target.checked)} className="mt-0.5 h-4 w-4 [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" />
                <span>{t("autopilot.resolve.dialog.rest")}</span>
              </label>
              <p id={`${id}-rest-help`} className="pl-6 text-xs text-muted-foreground [@media(pointer:coarse)]:pl-7">{t("autopilot.resolve.dialog.restHelp")}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" className={TARGET} onClick={onClose}>{t("autopilot.resolve.dialog.close")}</Button>
              <Button type="button" className={TARGET} disabled={starting || where.busy} onClick={() => void start()}>
                {starting ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("autopilot.resolve.dialog.start")}
              </Button>
            </div>
          </div>
        ) : running ? (
          <div className="space-y-4">
            <ResolutionJobSummary bookId={bookId} job={job} />
            <ResolutionProgressPanel bookId={bookId} job={job} compact summarized />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" className={TARGET} onClick={onClose}>{t("autopilot.resolve.dialog.close")}</Button>
            </div>
          </div>
        ) : (
          <Result bookId={bookId} onClose={onClose} resume={canResume ? () => void resume() : null} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the job ended with: a list of what happened to each draft, what it cost, what «for all the next ones» changed, and what to do next. */
function Result({ bookId, onClose, resume }: { bookId: string; onClose: () => void; resume: (() => void) | null }) {
  const { t } = useTranslation();
  const job = useProposalsResolution((store) => store.jobs[bookId]);
  if (!job) return null;
  const result = job.result;
  const rows = result?.drafts.map((draft) => resolvedRow(draft, t)) ?? [];
  const restRuns = result?.rest?.runs ?? 0;
  return (
    <div className="space-y-4">
      <ResolutionProgressPanel bookId={bookId} job={job} compact />
      <ResolutionTruthLines bookId={bookId} job={job} />
      {job.state === "failed" && (
        <p role="alert" className="rounded-md bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">{t("autopilot.resolve.dialog.failed", { error: job.error ?? "" })}</p>
      )}
      {job.state === "cancelled" && <p className="text-sm">{t("autopilot.resolve.dialog.cancelled")}</p>}
      {job.adoptMode && <p className="text-xs text-muted-foreground">{t(job.adoptMode === "preapproved" ? "autopilot.resolve.mode.preapproved" : "autopilot.resolve.mode.review")}</p>}
      {job.state === "done" && rows.length === 0 && <p className="text-sm">{t("autopilot.resolve.dialog.none")}</p>}
      {rows.length > 0 && (
        <ul aria-label={t("autopilot.resolve.dialog.resultList")} className="space-y-2">
          {rows.map((row) => {
            const style = OUTCOME_STYLE[row.outcome];
            const Icon = style.icon;
            return (
              <li key={row.id} data-outcome={row.outcome} className="space-y-1 rounded-lg border p-2.5 text-sm">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium">{row.target}</span>
                  <span className={cn("inline-flex min-h-6 items-center gap-1 rounded-full px-2 text-xs font-medium", style.tone)}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{row.outcomeLabel}</span>
                </p>
                <p className="break-words">{row.detail}</p>
                {row.rationale && <p className="break-words text-xs text-muted-foreground">{t("autopilot.resolve.dialog.reason")} {row.rationale}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {result && result.problems.length > 0 && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="font-medium">{t("autopilot.resolve.dialog.problems")}</p>
          <ul className="list-disc space-y-0.5 pl-5">{result.problems.map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
        </div>
      )}
      {result && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>{t("autopilot.resolve.dialog.usage", { count: result.usage.calls })}</p>
                    {(job.rest || result.rest) && <p>{t("autopilot.resolve.dialog.restDone")}{restRuns > 0 ? ` ${t("autopilot.resolve.dialog.restRuns", { count: restRuns })}` : ""}</p>}
        </div>
      )}
      <div className="space-y-2">
        {resume && <p className="text-xs text-muted-foreground">{t("autopilot.resolve.dialog.resumeHint")}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className={TARGET} onClick={onClose}>{t("autopilot.resolve.dialog.close")}</Button>
          <Button asChild variant="outline" className={TARGET}>
            <Link to={studioHref(bookId)} onClick={onClose}><BookOpen className="h-4 w-4" aria-hidden="true" />{t("autopilot.resolve.studio")}</Link>
          </Button>
          {resume && <Button type="button" className={TARGET} onClick={resume}><Play className="h-4 w-4" aria-hidden="true" />{t("autopilot.actions.resume")}</Button>}
        </div>
      </div>
    </div>
  );
}
