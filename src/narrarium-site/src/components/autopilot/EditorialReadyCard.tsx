import { Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, Clapperboard, Loader2 } from "lucide-react";
import type { SynopsisResolveBy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { dismissProposalsJob, editorialReady, RESOLVE_BY, RESOLVE_KEY, studioHref, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { withAutopilotTranslations } from "@/i18n/autopilot";

// The dialog is a chunk of its own: nothing of it is loaded until the author presses one of the two buttons.
const ResolveProposalsDialog = lazy(withAutopilotTranslations(() => import("@/components/autopilot/ResolveProposalsDialog").then((module) => ({ default: module.ResolveProposalsDialog }))));

const TARGET = "[@media(pointer:coarse)]:h-11";

/**
 * The card of an autopilot that is paused because its editorial runs are over (`editorialReady`): it says what the engine said (the proposals wait in the Studio, next to the active version),
 * leads to the Studio, and offers the two ways to ask the Director — or the Director and the Brainstormer — to think about them. The message is said here, once: the band of the page does not
 * say it again. The two buttons open the dialog that explains what they do and never do; a job that goes on is said under them, with the way back to the dialog, and a job that ended while
 * the dialog was closed has its result waiting there. Nothing is resumed by itself.
 */
export function EditorialReadyCard({ bookId }: { bookId: string }) {
  const { t } = useTranslation();
  const titleId = useId();
  const view = useBookAutopilotView(bookId);
  const control = useAutopilotControl(bookId);
  const { busy, operation, commands } = useAutopilotActions(bookId);
  const job = useProposalsResolution((store) => store.jobs[bookId]);
  const [dialog, setDialog] = useState<SynopsisResolveBy | null>(null);
  const ready = !control.running && editorialReady(view.snapshot?.state, control.status);
  const read = useRef(commands.readResolveProposals);
  read.current = commands.readResolveProposals;

  // A job of the personal server that goes on, or one that ended while the page was away, is found when the card appears.
  useEffect(() => {
    if (ready) void read.current();
  }, [ready, bookId]);

  if (!ready) return null;
  const message = control.summary?.message;
  // Another operation holds the book (a start on its way, the job itself): the buttons are there, and wait.
  const held = busy !== null || operation !== null;

  const close = () => {
    // The result of a job that ended goes once the author has seen it; a job that goes on stays.
    dismissProposalsJob(bookId);
    setDialog(null);
  };
  const line = job
    ? job.state === "running"
      ? job.progress ? t("autopilot.resolve.running", { index: job.progress.index, total: job.progress.total }) : t("autopilot.resolve.runningStart")
      : job.state === "done" ? t("autopilot.resolve.finished")
        : job.state === "cancelled" ? t("autopilot.resolve.dialog.cancelled")
          : t("autopilot.resolve.dialog.failed", { error: job.error ?? "" })
    : "";

  return (
    <section aria-labelledby={titleId} data-editorial-ready className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id={titleId} className="text-base font-semibold">{t("autopilot.resolve.title")}</h2>
      {message && <p className="text-sm">{message}</p>}
      <div role="group" aria-label={t("autopilot.resolve.actionsLabel")} className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className={TARGET}>
          <Link to={studioHref(bookId)}><BookOpen className="h-4 w-4" aria-hidden="true" />{t("autopilot.resolve.studio")}</Link>
        </Button>
        {RESOLVE_BY.map((by) => (
          <Button key={by} type="button" variant="outline" className={TARGET} disabled={held} onClick={() => setDialog(by)}>
            <Clapperboard className="h-4 w-4" aria-hidden="true" />{t(`autopilot.resolve.${by === "director" ? "byDirector" : "byDirectorBrainstormer"}`)}
          </Button>
        ))}
      </div>
      {/* Always there, so that a screen reader hears it appear; it changes at each proposal, not at each step. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {job && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="flex items-center gap-1.5">
              {job.state === "running" && <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />}
              <span>{line}</span>
            </span>
            <Button type="button" size="sm" variant="outline" className={TARGET} onClick={() => setDialog(job.by ?? "director")}>
              {job.state === "running" ? t("autopilot.resolve.show") : t("autopilot.resolve.showResult")}
            </Button>
          </div>
        )}
      </div>
      {dialog && (
        <Suspense fallback={null}>
          <ResolveProposalsDialog key={RESOLVE_KEY[dialog]} bookId={bookId} by={dialog} onClose={close} />
        </Suspense>
      )}
    </section>
  );
}
