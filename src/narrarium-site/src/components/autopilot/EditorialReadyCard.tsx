import { Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, Clapperboard, Loader2 } from "lucide-react";
import type { SynopsisResolveBy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { editorialReady, finishedRounds, ROUNDS_LISTED, studioResultHref, type FinishedRound } from "@/autopilot/editorialRound";
import { dismissProposalsJob, RESOLVE_BY, RESOLVE_KEY, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { withAutopilotTranslations } from "@/i18n/autopilot";

// The dialog is a chunk of its own: nothing of it is loaded until the author presses one of the two buttons.
const ResolveProposalsDialog = lazy(withAutopilotTranslations(() => import("@/components/autopilot/ResolveProposalsDialog").then((module) => ({ default: module.ResolveProposalsDialog }))));

const TARGET = "[@media(pointer:coarse)]:h-11";

type Say = (key: string, options?: Record<string, unknown>) => string;

/** How a run ended, in words (a status this version does not know is said as it is). */
function outcomeText(t: Say, status: string): string {
  return t(`autopilot.roundDone.outcome.${status}`, { defaultValue: status });
}

/** The line that says which round ended (or how many), with how it ended when there is only one. */
function leadText(t: Say, rounds: readonly FinishedRound[]): string {
  if (rounds.length === 0) return t("autopilot.roundDone.card.leadNone");
  if (rounds.length > 1) return t("autopilot.roundDone.card.leadMany", { count: rounds.length });
  const [only] = rounds;
  const outcome = outcomeText(t, only.status);
  return only.scope ? t("autopilot.roundDone.card.leadOne", { scope: only.scope, outcome }) : t("autopilot.roundDone.card.leadOneUnnamed", { outcome });
}

/**
 * The card of an autopilot that stopped on purpose because its editorial runs are over (`editorialReady`). It is the place that says what happens now: which rounds ended and how
 * (their chapters, when the engine said them), then three steps — look at the drafts in the Studio next to the active version, decide them, and the autopilot stays stopped until it is
 * resumed (it does not wait for a check on a step, and nobody decides for the author unless the Director is asked). The main action leads to the drafts in the Studio; asking the Director,
 * or the Director and the Brainstormer, is the alternative, and opens the dialog that explains what it does and never does. A job that goes on is said under the buttons, with the way
 * back to the dialog, and a job that ended while the dialog was closed has its result waiting there. Nothing is resumed by itself.
 */
export function EditorialReadyCard({ bookId }: { bookId: string }) {
  const { t } = useTranslation();
  const titleId = useId();
  const alternativeId = useId();
  const alternativeHintId = useId();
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
  // Another operation holds the book (a start on its way, the job itself): the buttons are there, and wait.
  const held = busy !== null || operation !== null;
  const rounds = finishedRounds(view.snapshot?.state?.editorial);
  const listed = rounds.slice(0, ROUNDS_LISTED);
  const unlisted = rounds.length - listed.length;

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
      <h2 id={titleId} className="text-base font-semibold">{t("autopilot.roundDone.card.title")}</h2>
      <p data-round-lead className="text-sm">{leadText(t, rounds)}</p>
      {rounds.length > 1 && (
        <ul aria-label={t("autopilot.roundDone.card.listLabel")} data-round-list className="list-disc space-y-0.5 pl-5 text-sm">
          {listed.map((round) => (
            <li key={round.runId}>{round.scope ? t("autopilot.roundDone.card.item", { scope: round.scope, outcome: outcomeText(t, round.status) }) : t("autopilot.roundDone.card.itemUnnamed", { outcome: outcomeText(t, round.status) })}</li>
          ))}
          {unlisted > 0 && <li className="list-none text-muted-foreground">{t("autopilot.roundDone.card.more", { count: unlisted })}</li>}
        </ul>
      )}
      <ol aria-label={t("autopilot.roundDone.card.stepsLabel")} data-round-steps className="list-decimal space-y-1 pl-5 text-sm">
        <li>{t("autopilot.roundDone.card.look")}</li>
        <li>{t("autopilot.roundDone.card.decide")}</li>
        <li>{t("autopilot.roundDone.card.stopped")}</li>
      </ol>
      <div role="group" aria-label={t("autopilot.resolve.actionsLabel")} className="flex flex-wrap gap-2">
        <Button asChild className={TARGET}>
          <Link to={studioResultHref(bookId)}><BookOpen className="h-4 w-4" aria-hidden="true" />{t("autopilot.roundDone.studio")}</Link>
        </Button>
      </div>
      <div role="group" aria-labelledby={alternativeId} aria-describedby={alternativeHintId} className="space-y-2 border-t pt-3">
        <p id={alternativeId} className="text-sm font-medium">{t("autopilot.roundDone.card.alternative")}</p>
        <p id={alternativeHintId} className="text-xs text-muted-foreground">{t("autopilot.roundDone.card.alternativeHint")}</p>
        <div className="flex flex-wrap gap-2">
          {RESOLVE_BY.map((by) => (
            <Button key={by} type="button" variant="outline" className={TARGET} disabled={held} onClick={() => setDialog(by)}>
              <Clapperboard className="h-4 w-4" aria-hidden="true" />{t(`autopilot.resolve.${by === "director" ? "byDirector" : "byDirectorBrainstormer"}`)}
            </Button>
          ))}
        </div>
      </div>
      {/* Always there, so that a screen reader hears it appear; it changes at each proposal, not at each step. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {job && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="flex items-center gap-1.5">
              {job.state === "running" && <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />}
              <span>{t("autopilot.resolve.live.title")}: {line}</span>
            </span>
            <span className="text-xs text-muted-foreground">{t("autopilot.resolve.live.operation", { host: job.host ?? "browser" })}{job.adoptMode ? ` · ${t(job.adoptMode === "preapproved" ? "autopilot.resolve.mode.preapprovedShort" : "autopilot.resolve.mode.reviewShort")}` : ""}{job.usage ? ` · ${t("autopilot.resolve.live.usage", { calls: job.usage.calls, tokens: job.usage.tokens ?? 0, cost: job.usage.cost?.toFixed(4) ?? "—" })}` : ""}</span>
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
