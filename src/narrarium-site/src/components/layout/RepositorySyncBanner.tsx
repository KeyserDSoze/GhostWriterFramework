import { AlertTriangle, Github, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { triggerCurrentRepositorySync, useRepositorySyncStore, type RepositorySyncOperation } from "@/store/repositorySyncStore";
import { useRepositorySyncState } from "@/store/repositorySyncState";
import { RECOVERY_STEPS } from "@/repository/recoveryRun";
import { currentStep, liveLine, stepDetail, stepLabel, stepNumber } from "@/components/repository/recoveryText";
import { useNow } from "@/components/repository/RecoveryProgressPanel";
import "@/i18n/localFirst";

/** What the person asked the banner to open: the window of recovery (it checks GitHub as it opens), for this exact repository. */
function openRecovery(target: unknown): void {
  window.dispatchEvent(new CustomEvent("narrarium:open-repository-conflicts", { detail: { target } }));
}

function Frame({ kind, tone, alert = true, children }: { kind: string; tone: "attention" | "info" | "error"; alert?: boolean; children: ReactNode }) {
  const look = {
    attention: "border-amber-500/50 bg-amber-500/15 text-amber-950 dark:text-amber-100",
    info: "border-sky-500/30 bg-sky-500/10",
    error: "border-red-500/40 bg-red-500/10",
  }[tone];
  return (
    <div data-repository-sync-banner={kind} role={alert ? "alert" : undefined} className={`shrink-0 border-b px-3 py-2 text-sm ${look}`}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const Message = ({ children }: { children: ReactNode }) => <p className="min-w-[12rem] flex-1 break-words font-medium">{children}</p>;

/** While a recovery runs, the banner says what the window says: the same step, its numbers and what it waits for, from the one state in the store. */
function RecoveryWords() {
  const { t, i18n } = useTranslation();
  const view = useRepositorySyncStore((store) => store.recovery?.snapshot.view);
  const now = useNow(view?.state === "running");
  useEffect(() => { void import("@/i18n/repositoryConflicts"); }, []);
  const step = view ? currentStep(view) : undefined;
  if (!view || !step) return <>{t("localFirst.syncingBannerPlain")}</>;
  const detail = stepDetail(t, view, step, i18n.language);
  const live = liveLine(t, view, now);
  const extra = [detail, live].filter(Boolean).join(" · ");
  return <>{t("localFirst.recoveryBanner", { number: stepNumber(view, step), total: RECOVERY_STEPS[view.kind].length, step: stepLabel(t, view, step), detail: extra ? ` (${extra})` : "" })}</>;
}

function operationWords(operation: RepositorySyncOperation, t: ReturnType<typeof useTranslation>["t"]): ReactNode {
  if (operation.kind === "recover-github" || operation.kind === "recover-local" || operation.kind === "apply") return <RecoveryWords />;
  if (operation.kind === "check") return t("localFirst.checkingBanner");
  return operation.step ? t("localFirst.syncingBanner", { step: t(`repoStatus.step.${operation.step}`) }) : t("localFirst.syncingBannerPlain");
}

/**
 * The banner under the top bar: the one sentence about the repository of the book, drawn from the same derived state as the pill and the window of recovery
 * (`useRepositorySyncState`), with the one action that moves it forward. It holds no state of its own about the sync.
 */
export function RepositorySyncBanner() {
  const { t } = useTranslation();
  const state = useRepositorySyncState();
  const current = useRepositorySyncStore((store) => store.current);
  const [now, setNow] = useState(Date.now());
  const countdown = state?.kind === "waiting" ? state.nextSyncAt : null;
  useEffect(() => {
    if (!countdown) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [countdown]);
  if (!state || !current?.target) return null;
  const target = current.target;
  const retry = (
    <Button className="min-h-11" size="sm" variant="outline" onClick={() => void triggerCurrentRepositorySync()}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("localFirst.retrySync")}</Button>
  );

  switch (state.kind) {
    case "diverged":
      return (
        <Frame kind="diverged" tone="attention">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Message>{state.files !== null ? t("repoStatus.conflictBanner", { count: state.files }) : t(state.mergeable ? "localFirst.divergedMergeableBanner" : "localFirst.divergedBanner")}</Message>
          <Button className="min-h-11" size="sm" variant="outline" onClick={() => openRecovery(target)}>{t(state.files !== null ? "repoStatus.openConflictResolver" : state.mergeable ? "repoStatus.combineAndSync" : "repoStatus.checkAndFix")}</Button>
        </Frame>
      );
    case "syncing":
      // A quiet automatic sync with nothing waiting is not worth moving the page for; the pill still says it.
      if (state.changes === 0 && state.operation.kind === "sync" && state.operation.reason !== "manual") return null;
      return (
        <Frame kind="syncing" tone="info" alert={false}>
          <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <p role={["recover-github", "recover-local", "apply"].includes(state.operation.kind) ? undefined : "status"} className="min-w-[12rem] flex-1 break-words font-medium" data-repository-sync-words>{operationWords(state.operation, t)}</p>
        </Frame>
      );
    case "failed":
      return (
        <Frame kind="failed" tone="error">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Message>{t("localFirst.failedBanner", { reason: state.message })}</Message>
          {retry}
          <Button className="min-h-11" size="sm" variant="outline" onClick={() => openRecovery(target)}>{t("repoStatus.recoveryOptions")}</Button>
        </Frame>
      );
    case "needs-recovery":
      return (
        <Frame kind="needs-recovery" tone="error">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Message>{t("localFirst.repositoryStatusReadFailed")}</Message>
          {retry}
        </Frame>
      );
    case "waiting": {
      const seconds = state.nextSyncAt ? Math.max(0, Math.ceil((state.nextSyncAt - now) / 1000)) : null;
      const timing = seconds === null
        ? t("localFirst.pendingManual")
        : seconds < 60 ? t("localFirst.pendingSeconds", { count: seconds }) : t("localFirst.pendingMinutes", { count: Math.ceil(seconds / 60) });
      return (
        <Frame kind="pending" tone="info" alert={false}>
          <Message>{t("localFirst.pendingChanges", { count: state.changes })} · {timing}</Message>
          <Button className="min-h-11" size="sm" variant="outline" onClick={() => void triggerCurrentRepositorySync()}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("repoStatus.sync")}</Button>
        </Frame>
      );
    }
    case "not-connected":
    case "offline":
      return (
        <Frame kind={state.kind === "offline" ? "offline" : "no-credential"} tone="attention">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Message>{t(state.kind === "not-connected" ? "localFirst.disconnectedBannerNoCredential" : "localFirst.disconnectedBannerOffline", { count: state.changes })}</Message>
          {state.kind === "not-connected" ? (
            <Button asChild className="min-h-11" size="sm" variant="outline"><Link to="/app/settings/github"><Github className="h-4 w-4" aria-hidden="true" />{t("localFirst.connectGitHub")}</Link></Button>
          ) : (
            <Button className="min-h-11" size="sm" variant="outline" disabled><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("localFirst.waitForConnection")}</Button>
          )}
        </Frame>
      );
    default:
      return null;
  }
}
