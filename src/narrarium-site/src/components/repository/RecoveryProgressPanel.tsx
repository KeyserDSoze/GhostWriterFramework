import "@/i18n/repositoryConflicts";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, Circle, Copy, Info, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RECOVERY_STEPS, type RecoverySnapshot, type RecoveryStepView, type RecoveryView } from "@/repository/recoveryRun";
import { currentStep, failureWhat, formatBytes, formatDuration, isStalled, liveLine, stepDetail, stepLabel, stepNumber } from "@/components/repository/recoveryText";

/** A clock that ticks every second while `active`: the seconds on the screen move without the operation reporting anything. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function StepMark({ status }: { status: RecoveryStepView["status"] }) {
  if (status === "current") return <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />;
  if (status === "done") return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />;
  if (status === "failed") return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden />;
  return <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/**
 * The steps of a recovery, drawn from its `RecoveryView` (the one state the banner and the details read too): every step with its mark in words, its
 * numbers, and for the current one how long it has been running and what it waits for. The screen reader hears a step when it starts, never the seconds.
 */
export function RecoverySteps({ view, headingRef, headingId }: { view: RecoveryView; headingRef?: React.RefObject<HTMLHeadingElement>; headingId: string }) {
  const { t, i18n } = useTranslation();
  const running = view.state === "running";
  const now = useNow(running);
  const step = currentStep(view);
  const stalled = isStalled(view, now);
  const total = RECOVERY_STEPS[view.kind].length;
  const live = liveLine(t, view, now);
  const announce = view.state === "failed" ? t("repositoryConflicts.recoveryLive.announceFailed")
    : view.state === "succeeded" ? t("repositoryConflicts.recoveryLive.announceDone")
      : stalled && step ? t("repositoryConflicts.recoveryLive.announceStalled", { number: stepNumber(view, step) })
        : view.wait && view.wait.kind === "rate-limit" ? t("repositoryConflicts.recoveryLive.announceRateLimit")
          : step ? t("repositoryConflicts.recoveryLive.announceStep", { number: stepNumber(view, step), total, step: stepLabel(t, view, step) }) : "";
  return (
    <section className="space-y-3" aria-labelledby={headingId} data-sync-progress data-recovery-steps={view.kind}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t(`repositoryConflicts.recoveryRun.title.${view.kind}`)}</h3>
      <p role="status" className="sr-only" data-recovery-announce>{announce}</p>
      <ol className="space-y-2" data-sync-steps>
        {view.steps.map((entry) => {
          const detail = stepDetail(t, view, entry, i18n.language);
          const active = entry.status === "current";
          return (
            <li key={entry.id} data-sync-step={entry.id} data-state={entry.status} className="flex items-start gap-2 text-sm">
              <StepMark status={entry.status} />
              <span className={cn("min-w-0 break-words", active && "font-medium", entry.status === "pending" && "text-muted-foreground")}>
                <span className="tabular-nums">{stepNumber(view, entry)}. </span>{stepLabel(t, view, entry)}
                {detail ? <span className="block text-xs font-normal text-muted-foreground" data-step-detail>{detail}</span> : null}
                {active && live ? <span className="block text-xs font-normal text-amber-800 dark:text-amber-300" data-recovery-live>{live}</span> : null}
                <span className="sr-only"> — {t(`repositoryConflicts.recoveryRun.state.${entry.status}`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {running && step?.startedAt && (
        <p className="text-xs text-muted-foreground tabular-nums" data-recovery-elapsed>{t("repositoryConflicts.recoveryLive.elapsed", { step: formatDuration(now - step.startedAt), total: formatDuration(now - view.startedAt) })}</p>
      )}
    </section>
  );
}

/** The note that the operation seems stuck, with its two ways out. */
export function RecoveryStallNote({ view, onRetry }: { view: RecoveryView; onRetry: () => void }) {
  const { t } = useTranslation();
  const now = useNow(view.state === "running");
  const step = currentStep(view);
  if (!step || !isStalled(view, now)) return null;
  return (
    <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/5 p-3 text-sm" data-recovery-stall>
      <p className="flex items-start gap-2 font-medium"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-500" aria-hidden />{t("repositoryConflicts.recoveryStall.title", { number: stepNumber(view, step), step: stepLabel(t, view, step) })}</p>
      <p className="text-muted-foreground">{t("repositoryConflicts.recoveryStall.text", { seconds: Math.floor((now - view.lastProgressAt) / 1000) })}</p>
      <Button type="button" className="min-h-11" onClick={onRetry}>{t("repositoryConflicts.recoveryStall.retry")}</Button>
    </div>
  );
}

/** What can and cannot be stopped, said before and while it runs. */
export function RecoveryStopNote({ view }: { view: RecoveryView }) {
  const { t } = useTranslation();
  if (view.state !== "running") return null;
  if (view.pastPointOfNoReturn) return <p className="text-xs text-muted-foreground" data-recovery-no-return>{t(view.kind === "local" ? "repositoryConflicts.recoveryRun.noReturnLocal" : "repositoryConflicts.recoveryRun.noReturn", { files: view.facts.localFiles ?? 0 })}</p>;
  return <p className="text-xs text-muted-foreground">{t("repositoryConflicts.recoveryRun.canStop")}</p>;
}

/** The technical log of the operation, collapsed, with a button that copies it. */
export function RecoveryDetails({ snapshot, label, open }: { snapshot: RecoverySnapshot; label: string; open?: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const { view, log } = snapshot;
  const text = [
    `Narrarium recovery: ${view.kind} · ${label}`,
    `Outcome: ${view.state}${view.failure ? ` (${view.failure.technical})` : ""}`,
    `Requests: ${view.requests} · failed or retried: ${view.failures} · attempts: ${view.attempt}`,
    ...view.steps.map((step) => `Step ${step.id}: ${step.status}${step.total !== undefined ? ` ${step.done ?? 0}/${step.total}` : ""}`),
    "",
    ...log.map((entry) => `${new Date(entry.at).toISOString()} ${entry.level.toUpperCase()} ${entry.text}`),
  ].join("\n");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <details open={open} className="rounded-md border bg-background text-sm" data-recovery-details>
      <summary className="flex min-h-11 cursor-pointer items-center px-3 font-medium">{t("repositoryConflicts.details.title")} <span className="ml-2 text-xs font-normal text-muted-foreground">{t("repositoryConflicts.details.summary", { requests: view.requests, retries: view.failures, attempts: view.attempt })}</span></summary>
      <div className="space-y-2 border-t p-3">
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-muted/50 p-2 font-mono text-xs" tabIndex={0}>{text}</pre>
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void copy()}><Copy className="h-4 w-4" aria-hidden />{t("repositoryConflicts.recoveryFailed.copyDetails")}</Button>
        <p role="status" className="text-xs text-muted-foreground">{copied ? t("repositoryConflicts.recoveryFailed.copied") : ""}</p>
      </div>
    </details>
  );
}

/** Why the recovery did not finish, in sentences: where it stopped, what happened, what is safe. */
export function RecoveryFailureNote({ view, focusRef }: { view: RecoveryView; focusRef?: React.RefObject<HTMLDivElement> }) {
  const { t, i18n } = useTranslation();
  const failure = view.failure;
  if (!failure) return null;
  const step = view.steps.find((entry) => entry.id === failure.stepId);
  const total = RECOVERY_STEPS[view.kind].length;
  return (
    <div ref={focusRef} tabIndex={-1} role="alert" className="space-y-1.5 rounded-md border border-red-500/50 bg-red-500/5 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-recovery-failure>
      <p className="flex items-start gap-2 font-medium"><XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden />{t("repositoryConflicts.recoveryFailed.title")}</p>
      {step && <p>{t("repositoryConflicts.recoveryFailed.where", { number: RECOVERY_STEPS[view.kind].indexOf(step.id) + 1, total, step: stepLabel(t, view, step) })}</p>}
      <p className="break-words">{failureWhat(t, failure, i18n.language)}</p>
      {failure.path && <p className="break-all text-xs text-muted-foreground"><code>{failure.path}</code></p>}
      <p className="font-medium">{t(failure.safe === "unchanged" ? "repositoryConflicts.recoveryFailed.unchanged" : "repositoryConflicts.recoveryFailed.safetyCopy")}</p>
      {failure.safe === "unchanged" && (view.steps.find((entry) => entry.id === "transfer")?.done ?? 0) > 0 && <p className="text-xs text-muted-foreground">{t("repositoryConflicts.recoveryFailed.keepDownloaded")}</p>}
    </div>
  );
}

/** What a recovery that ended well did, in numbers. */
export function RecoverySuccessNote({ view, reload, focusRef }: { view: RecoveryView; reload: boolean; focusRef: React.RefObject<HTMLDivElement> }) {
  const { t, i18n } = useTranslation();
  const transfer = view.steps.find((step) => step.id === "transfer");
  const duration = formatDuration((view.endedAt ?? Date.now()) - view.startedAt);
  const numbers = {
    downloaded: transfer?.done ?? 0,
    uploaded: transfer?.done ?? 0,
    size: formatBytes(transfer?.bytes ?? 0, i18n.language),
    unchanged: view.facts.unchangedFiles ?? 0,
  };
  return (
    <div ref={focusRef} tabIndex={-1} role="status" data-conflicts-outcome data-recovery-success className="space-y-2 rounded-md border border-emerald-600/40 bg-emerald-500/10 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <h3 className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />{t("repositoryConflicts.recovery.done")}</h3>
      <p>{t(view.kind === "local" ? "repositoryConflicts.recoveryDone.local" : "repositoryConflicts.recoveryDone.github", numbers)}</p>
      <p className="text-xs text-muted-foreground">{t("repositoryConflicts.recoveryDone.in", { time: duration })}</p>
      <p>{t(reload ? "repositoryConflicts.recovery.doneReload" : "repositoryConflicts.recovery.doneLocal")}</p>
    </div>
  );
}

export function RecoveryCancelledNote({ focusRef }: { focusRef?: React.RefObject<HTMLDivElement> }) {
  const { t } = useTranslation();
  return (
    <div ref={focusRef} tabIndex={-1} role="status" className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-recovery-cancelled>
      <p className="flex items-start gap-2 font-medium"><Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{t("repositoryConflicts.recoveryCancelled.title")}</p>
      <p className="text-muted-foreground">{t("repositoryConflicts.recoveryCancelled.text")}</p>
    </div>
  );
}
