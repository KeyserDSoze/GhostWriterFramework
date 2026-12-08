import type { TFunction } from "i18next";
import { RECOVERY_STALL_MS, RECOVERY_STEPS, type RecoveryFailure, type RecoveryStepView, type RecoveryView } from "@/repository/recoveryRun";

export function formatBytes(bytes: number, language: string): string {
  const number = (value: number, fraction: number) => new Intl.NumberFormat(language, { maximumFractionDigits: fraction }).format(value);
  if (bytes < 1024) return `${number(bytes, 0)} B`;
  if (bytes < 1024 * 1024) return `${number(bytes / 1024, 1)} KB`;
  return `${number(bytes / (1024 * 1024), 1)} MB`;
}

/** A length of time in words a person reads at a glance: «12 s», «3 min 05 s». */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

export function currentStep(view: RecoveryView): RecoveryStepView | undefined {
  return view.steps.find((step) => step.status === "current") ?? view.steps.find((step) => step.status === "failed");
}

export function stepNumber(view: RecoveryView, step: RecoveryStepView): number {
  return RECOVERY_STEPS[view.kind].indexOf(step.id) + 1;
}

export function stepLabel(t: TFunction, view: RecoveryView, step: RecoveryStepView): string {
  return t(`repositoryConflicts.recoveryStep.${view.kind}.${step.id}`);
}

/** The numbers that belong to a step, in words; `null` when there are none yet. */
export function stepDetail(t: TFunction, view: RecoveryView, step: RecoveryStepView, language: string): string | null {
  const size = (bytes: number | undefined) => formatBytes(bytes ?? 0, language);
  const { facts } = view;
  if (step.id === "prepare") {
    if (facts.localFiles === undefined) return step.status === "current" ? t("repositoryConflicts.recoveryDetail.prepareWaiting") : null;
    return t("repositoryConflicts.recoveryDetail.prepareFiles", { files: facts.localFiles, size: size(facts.localBytes) });
  }
  if (step.id === "list") {
    if (step.status === "pending" || facts.remoteFiles === undefined) return null;
    return t("repositoryConflicts.recoveryDetail.listFiles", { files: facts.remoteFiles, size: size(facts.remoteBytes) });
  }
  if (step.id === "transfer" || step.id === "publish") {
    if (step.status === "pending") return null;
    if (step.total === undefined) return null;
    if (step.total === 0) return t(view.kind === "local" ? "repositoryConflicts.recoveryDetail.transferNothingLocal" : "repositoryConflicts.recoveryDetail.transferNothing");
    if (step.totalBytes) return t("repositoryConflicts.recoveryDetail.transfer", { done: step.done ?? 0, total: step.total, bytes: size(step.bytes), totalBytes: size(step.totalBytes) });
    return t("repositoryConflicts.recoveryDetail.transferCount", { done: step.done ?? 0, total: step.total });
  }
  return null;
}

/** Whether the operation has made no progress for too long and waits for nothing it can name (a pause that GitHub asked for is not a stall). */
export function isStalled(view: RecoveryView, now: number): boolean {
  if (view.state !== "running" || view.pastPointOfNoReturn || view.cancelling) return false;
  if (view.wait && view.wait.until > now) return false;
  return now - view.lastProgressAt >= RECOVERY_STALL_MS;
}

/** What the operation waits for right now, as a sentence with its seconds; `null` while it is simply working. */
export function liveLine(t: TFunction, view: RecoveryView, now: number): string | null {
  if (view.state !== "running") return null;
  const wait = view.wait;
  if (wait && wait.until > now) {
    const seconds = Math.max(1, Math.ceil((wait.until - now) / 1000));
    if (wait.kind === "rate-limit") return t("repositoryConflicts.recoveryLive.rateLimit", { seconds });
    return t("repositoryConflicts.recoveryLive.retry", { status: wait.status ? ` (${wait.status})` : "", seconds, attempt: wait.attempt + 1, max: wait.maxAttempts });
  }
  const quiet = Math.floor((now - view.lastProgressAt) / 1000);
  return quiet >= 5 ? t("repositoryConflicts.recoveryLive.waitingAnswer", { seconds: quiet }) : null;
}

export function failureWhat(t: TFunction, failure: RecoveryFailure, language: string): string {
  const known = ["rate-limit", "abuse-limit", "timeout", "network", "service-unavailable", "deadline", "safety-too-large", "changed", "verify", "credential-invalid", "permission", "permission-unverified", "limit-exceeded", "not-found", "conflict"];
  const code = known.includes(failure.code) ? failure.code : "other";
  const reset = failure.resetAt ? new Date(failure.resetAt).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" }) : "—";
  return t(`repositoryConflicts.recoveryFailed.what.${code}`, { reset, status: failure.status ?? "5xx" });
}
