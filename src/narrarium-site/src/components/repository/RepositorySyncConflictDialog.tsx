import "@/i18n/repositoryConflicts";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, ChevronRight, Info, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ConflictDiff, ConflictDiffRow } from "@/components/diff/conflictDiff";
import { createConflictDiffer } from "@/components/diff/conflictDiffClient";
import type { RecloneEstimate, RepositorySyncConflict, RepositorySyncConflictResolution, RepositorySyncProgress, RepositorySyncStep, SyncResult } from "@/repository/repositoryService";
import type { RecoveryView } from "@/repository/recoveryRun";
import { useRepositorySyncStore } from "@/store/repositorySyncStore";
import { RecoveryCancelledNote, RecoveryDetails, RecoveryFailureNote, RecoverySteps, RecoveryStallNote, RecoveryStopNote, RecoverySuccessNote, useNow } from "@/components/repository/RecoveryProgressPanel";
import { currentStep, formatBytes, liveLine } from "@/components/repository/recoveryText";
import { cn } from "@/lib/utils";
import type { GitHubRemoteAvailability } from "@/github/remoteAvailability";

/** How applying the choices ended, as the caller (the top bar, which runs the sync) tells the window. */
export type ConflictApplyOutcome =
  | { kind: "done"; result: SyncResult; reload: boolean }
  | { kind: "stopped" }
  /** The caller gave the window a new list of files: something changed while the author chose, or GitHub changed again meanwhile. */
  | { kind: "replaced"; reason: "stale" | "changed" }
  | { kind: "nothing" }
  | { kind: "failed"; message: string };

export interface ConflictApplyControl {
  signal: AbortSignal;
  onProgress: (progress: RepositorySyncProgress) => void;
}

export type ConflictRecoveryOutcome =
  | { kind: "done"; reload: boolean }
  /** The person stopped it before anything was replaced: this device and GitHub are as they were. */
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

/** The estimate the confirmation shows (`loading` while it is read, `null` when it could not be): how big the version to download is. */
type EstimateState = RecloneEstimate | "loading" | null;

/** Whether the connection looks metered: a mobile network or the data saver, where a big download deserves a Wi-Fi network. */
function metered(): boolean {
  const connection = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(connection && (connection.type === "cellular" || connection.saveData === true || connection.effectiveType === "2g" || connection.effectiveType === "slow-2g"));
}

/** What the read-only check of GitHub found, as the caller (the top bar, which runs it) tells the window. `message` is a sentence for the person, never a raw error. */
export type ConflictPreflightOutcome =
  | { kind: "conflicts" }
  | { kind: "none" }
  | { kind: "failed"; message: string };

/** How the check ended for the window: the caller's outcome, or the window's own end of it (the person stopped it, or GitHub did not answer in time). */
type CheckEnd = ConflictPreflightOutcome | { kind: "timeout" } | { kind: "cancelled" };
type CheckResult = { kind: "mergeable" } | { kind: "stopped"; reason: "timeout" | "cancelled" | "failed"; message?: string } | null;

/** The check of GitHub never runs longer than this: after it the window says so and offers the choices anyway. */
export const CHECK_TIMEOUT_MS = 30_000;
/** After this long the window says the check is slow, not stuck, and that nothing has changed. */
const CHECK_SLOW_MS = 8_000;

type Stage = "choose" | "starting" | "checking" | "applying" | "recovering" | "recovered" | "done" | "failed";
type RecoveryConfirmation = "github" | "local" | null;
type Notice = "stopped" | "stale" | "changed" | "nothing";
type DiffState = ConflictDiff | "failed";

/** The steps a stop can still undo: nothing on this device or on GitHub has changed yet. */
const STOPPABLE: ReadonlySet<RepositorySyncStep> = new Set(["waiting", "checking", "downloading"]);
/** Rows of differences drawn at first, and added by each «Show more». */
const ROWS_AT_ONCE = 300;

const utf8 = new TextEncoder();

function formatSize(bytes: number, language: string): string {
  const number = (value: number, fraction: number) => new Intl.NumberFormat(language, { maximumFractionDigits: fraction }).format(value);
  if (bytes < 1024) return `${number(bytes, 0)} B`;
  if (bytes < 1024 * 1024) return `${number(bytes / 1024, 1)} KB`;
  return `${number(bytes / (1024 * 1024), 1)} MB`;
}

/** A choice between two versions: the whole line is the target, and the state is the mark of the radio, never only a colour. */
function Choice({ name, checked, disabled, label, ariaLabel, onChange }: { name: string; checked: boolean; disabled: boolean; label: string; ariaLabel: string; onChange: () => void }) {
  return (
    <label className={cn("flex min-h-11 min-w-0 items-center gap-2.5 rounded-md border bg-background px-3 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-background", checked && "border-primary bg-primary/5 font-medium", disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-accent/50")}>
      <input type="radio" name={name} checked={checked} disabled={disabled} aria-label={ariaLabel} onChange={onChange} className="h-4 w-4 shrink-0 accent-primary focus-visible:outline-none" />
      <span className="min-w-0 break-words">{label}</span>
    </label>
  );
}

/** A note of the window, in words and with an icon (never only a colour). */
function Note({ tone, role, focusRef, children }: { tone: "info" | "warning" | "error" | "success"; role?: "status" | "alert"; focusRef?: RefObject<HTMLDivElement>; children: ReactNode }) {
  const frame = { info: "border-border bg-muted/40", warning: "border-amber-500/50 bg-amber-500/5", error: "border-red-500/50 bg-red-500/5", success: "border-emerald-600/40 bg-emerald-500/10" }[tone];
  const icon = {
    info: <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />,
    warning: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-500" aria-hidden />,
    error: <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden />,
    success: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />,
  }[tone];
  return (
    <div ref={focusRef} role={role} tabIndex={focusRef ? -1 : undefined} className={cn("flex items-start gap-2 rounded-md border p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring", frame)}>
      {icon}
      <div className="min-w-0 flex-1 space-y-1.5 break-words">{children}</div>
    </div>
  );
}

function rowTone(type: ConflictDiffRow["type"]): string {
  if (type === "add") return "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200";
  if (type === "remove") return "bg-red-500/10 text-red-900 dark:text-red-200";
  return "text-foreground/80";
}

const DiffLine = memo(function DiffLine({ row }: { row: ConflictDiffRow }) {
  const { t } = useTranslation();
  if (row.type === "gap") {
    return (
      <tr className="bg-muted/50 text-muted-foreground">
        <td colSpan={4} className="px-2 py-0.5 text-center font-sans">⋯ {t("repositoryConflicts.diff.gap", { count: row.skipped ?? 0 })}</td>
      </tr>
    );
  }
  const sign = row.type === "add" ? "+" : row.type === "remove" ? "−" : "";
  const said = row.type === "add" ? t("repositoryConflicts.diff.onlyRemote") : row.type === "remove" ? t("repositoryConflicts.diff.onlyLocal") : t("repositoryConflicts.diff.same");
  return (
    <tr className={rowTone(row.type)}>
      <td className="select-none border-r px-1 text-right align-top tabular-nums text-muted-foreground">{row.oldNumber ?? ""}</td>
      <td className="select-none border-r px-1 text-right align-top tabular-nums text-muted-foreground">{row.newNumber ?? ""}</td>
      <td className="select-none px-1 text-center align-top"><span aria-hidden="true">{sign}</span><span className="sr-only">{said}</span></td>
      <td className="whitespace-pre-wrap px-2 align-top [overflow-wrap:anywhere]">
        {row.text || "\u00a0"}
        {row.clipped ? <span className="text-muted-foreground"> {t("repositoryConflicts.diff.clipped", { count: row.clipped })}</span> : null}
      </td>
    </tr>
  );
});

/** The differences of one file: only the changed lines and a few around them, long lines wrapped inside the block, a few hundred rows at a time. */
function DiffBlock({ path, diff }: { path: string; diff: DiffState | undefined }) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  if (diff === undefined) {
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />{t("repositoryConflicts.diff.comparing")}</p>;
  }
  if (diff === "failed") return <p className="text-xs text-muted-foreground">{t("repositoryConflicts.diff.failed")}</p>;
  if (!diff.rows.length) return <p className="text-xs text-muted-foreground">{t("repositoryConflicts.diff.identical")}</p>;
  const rows = diff.rows.slice(0, limit);
  const more = diff.rows.length - rows.length;
  return (
    <div className="min-w-0 space-y-2">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span><span aria-hidden="true" className="mr-1 inline-block w-4 rounded-sm bg-red-500/15 text-center font-mono text-red-900 dark:text-red-200">−</span>{t("repositoryConflicts.diff.legendLocal")}</span>
        <span><span aria-hidden="true" className="mr-1 inline-block w-4 rounded-sm bg-emerald-500/15 text-center font-mono text-emerald-900 dark:text-emerald-200">+</span>{t("repositoryConflicts.diff.legendRemote")}</span>
      </p>
      <div className="max-h-[min(24rem,55dvh)] min-w-0 overflow-auto overscroll-contain rounded-md border bg-background" data-conflict-diff>
        <table className="w-full table-fixed border-collapse font-mono text-xs leading-5">
          <caption className="sr-only">{t("repositoryConflicts.diff.caption", { path })}</caption>
          <colgroup>
            <col className="w-9 sm:w-12" />
            <col className="w-9 sm:w-12" />
            <col className="w-5" />
            <col />
          </colgroup>
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("repositoryConflicts.diff.columnLocal")}</th>
              <th scope="col">{t("repositoryConflicts.diff.columnRemote")}</th>
              <th scope="col">{t("repositoryConflicts.diff.columnChange")}</th>
              <th scope="col">{t("repositoryConflicts.diff.columnText")}</th>
            </tr>
          </thead>
          <tbody>{rows.map((row, index) => <DiffLine key={index} row={row} />)}</tbody>
        </table>
      </div>
      {more > 0 && (
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setLimit((current) => current + ROWS_AT_ONCE)}>
          {t("repositoryConflicts.diff.more", { count: Math.min(more, ROWS_AT_ONCE) })}
        </Button>
      )}
      {more === 0 && diff.hidden > 0 && <p className="text-xs text-muted-foreground">{t("repositoryConflicts.diff.hidden", { count: diff.hidden })}</p>}
    </div>
  );
}

/** One file changed on both sides: its path, what each side did, the two versions to keep, and its differences on request. */
const ConflictFile = memo(function ConflictFile({ conflict, index, uid, choice, diff, onChoose }: { conflict: RepositorySyncConflict; index: number; uid: string; choice: RepositorySyncConflictResolution | undefined; diff: DiffState | undefined; onChoose: (path: string, choice: RepositorySyncConflictResolution) => void }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const pathId = `${uid}-path-${index}`;
  const diffId = `${uid}-diff-${index}`;
  const side = useMemo(() => {
    const describe = (deleted: boolean, content: string | null) => deleted
      ? t("repositoryConflicts.side.deleted")
      : content === null ? t("repositoryConflicts.side.changed") : t("repositoryConflicts.side.sized", { state: t("repositoryConflicts.side.changed"), size: formatSize(utf8.encode(content).byteLength, i18n.language) });
    return t("repositoryConflicts.side.line", { local: describe(conflict.localDeleted, conflict.localContent), remote: describe(conflict.remoteDeleted, conflict.remoteContent) });
  }, [conflict, i18n.language, t]);
  const stats = conflict.kind !== "text" ? t("repositoryConflicts.binary")
    : diff === undefined ? t("repositoryConflicts.diff.comparing")
      : diff === "failed" ? t("repositoryConflicts.diff.failed")
        : diff.added + diff.removed === 0 ? t("repositoryConflicts.diff.identical")
          : t("repositoryConflicts.diff.stats", { added: diff.added, removed: diff.removed });
  return (
    <li className="min-w-0 space-y-2 rounded-lg border bg-background/70 p-3" data-conflict-file={conflict.path}>
      <code id={pathId} dir="auto" className="block break-all text-sm font-semibold">{conflict.path}</code>
      <p className="text-xs text-muted-foreground">{side}</p>
      <p className="text-xs text-muted-foreground">{stats}</p>
      <div role="radiogroup" aria-labelledby={pathId} className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Choice name={`${uid}-choice-${index}`} checked={choice === "local"} disabled={false} label={t("repositoryConflicts.choice.local")} ariaLabel={t("repositoryConflicts.choice.localFor", { path: conflict.path })} onChange={() => onChoose(conflict.path, "local")} />
        <Choice name={`${uid}-choice-${index}`} checked={choice === "remote"} disabled={false} label={t("repositoryConflicts.choice.remote")} ariaLabel={t("repositoryConflicts.choice.remoteFor", { path: conflict.path })} onChange={() => onChoose(conflict.path, "remote")} />
      </div>
      {choice === "remote" && <p className="text-xs text-muted-foreground">{t("repositoryConflicts.choice.remoteNote")}</p>}
      {conflict.kind === "text" && (
        <div className="min-w-0 space-y-2">
          <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2" aria-expanded={open} aria-controls={diffId} onClick={() => setOpen((current) => !current)}>
            <ChevronRight className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
            {t(open ? "repositoryConflicts.diff.hide" : "repositoryConflicts.diff.show")}
          </Button>
          <div id={diffId} hidden={!open} className="min-w-0">
            {open && <DiffBlock path={conflict.path} diff={diff} />}
          </div>
        </div>
      )}
    </li>
  );
});

/** The steps the sync has reached, in order, each with its mark in words; the current one is announced once, when it starts. */
function Progress({ id, reached, counts, focusRef }: { id: string; reached: RepositorySyncStep[]; counts: Partial<Record<RepositorySyncStep, { done: number; total: number }>>; focusRef: RefObject<HTMLHeadingElement> }) {
  const { t } = useTranslation();
  const current = reached[reached.length - 1];
  return (
    <section className="space-y-3" aria-labelledby={id} data-sync-progress>
      <h3 id={id} ref={focusRef} tabIndex={-1} className="text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("repositoryConflicts.progress.title")}</h3>
      <p role="status" className="sr-only">{current ? t("repositoryConflicts.progress.announce", { step: t(`repositoryConflicts.progress.step.${current}`) }) : ""}</p>
      <ol className="space-y-2" data-sync-steps>
        {reached.map((step) => {
          const active = step === current;
          const count = counts[step];
          return (
            <li key={step} data-sync-step={step} data-state={active ? "current" : "done"} className="flex items-start gap-2 text-sm">
              {active ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />}
              <span className={cn("min-w-0 break-words", active && "font-medium")}>
                {t(`repositoryConflicts.progress.step.${step}`)}
                {count && count.total > 0 ? <span className="text-muted-foreground"> ({t("repositoryConflicts.progress.count", count)})</span> : null}
                <span className="sr-only"> — {t(active ? "repositoryConflicts.progress.state.current" : "repositoryConflicts.progress.state.done")}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Outcome({ result, kept, taken, reload, combined, focusRef }: { result: SyncResult; kept: number; taken: number; reload: boolean; combined: boolean; focusRef: RefObject<HTMLDivElement> }) {
  const { t } = useTranslation();
  const others = Math.max(0, result.pulled - taken);
  return (
    <div ref={focusRef} tabIndex={-1} role="status" data-conflicts-outcome className="space-y-2 rounded-md border border-emerald-600/40 bg-emerald-500/10 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <h3 className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-300">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />
        {t(combined ? "repositoryConflicts.result.combinedTitle" : "repositoryConflicts.result.title")}
      </h3>
      {kept > 0 && <p>{t("repositoryConflicts.result.kept", { count: kept })}</p>}
      {taken > 0 && <p>{t("repositoryConflicts.result.taken", { count: taken })}</p>}
      {others > 0 && <p>{t("repositoryConflicts.result.pulled", { count: others })}</p>}
      {combined && result.keptLocal + result.pulled === 0 && result.pushed === 0 && <p>{t("repositoryConflicts.result.alreadyTogether")}</p>}
      <p>{result.pushed > 0 ? t("repositoryConflicts.result.published", { count: result.pushed }) : t("repositoryConflicts.result.nothingPublished")}</p>
      {result.unpublished > 0 && (
        <p className="flex items-start gap-2 font-medium text-amber-900 dark:text-amber-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-500" aria-hidden />{t("repositoryConflicts.result.unpublished", { count: result.unpublished })}</p>
      )}
      {reload && <p>{t("repositoryConflicts.result.reload")}</p>}
    </div>
  );
}

/** What a whole-book choice downloads or sends, and what is kept: said before the person confirms. */
function ConfirmFacts({ estimate, side }: { estimate: EstimateState; side: "github" | "local" }) {
  const { t, i18n } = useTranslation();
  const size = (bytes: number) => formatBytes(bytes, i18n.language);
  const mobile = metered();
  return (
    <div className="space-y-1.5 rounded-md border bg-background p-3 text-xs text-muted-foreground" data-recovery-confirm-facts>
      {estimate === "loading" && <p role="status" className="flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{t("repositoryConflicts.recoveryConfirm.sizing")}</p>}
      {side === "github" && estimate && estimate !== "loading" && <p className="text-foreground">{t("repositoryConflicts.recoveryConfirm.size", { files: estimate.remoteFiles, size: size(estimate.remoteBytes), download: estimate.downloadFiles, downloadSize: size(estimate.downloadBytes) })}</p>}
      {side === "github" && estimate === null && <p>{t("repositoryConflicts.recoveryConfirm.unknown")}</p>}
      {side === "github" && <p>{t("repositoryConflicts.recoveryConfirm.slow")}</p>}
      {side === "github" && mobile && <p className="flex items-start gap-1.5 font-medium text-amber-800 dark:text-amber-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("repositoryConflicts.recoveryConfirm.wifi")}</p>}
      <p>{estimate && estimate !== "loading"
        ? t(side === "github" ? "repositoryConflicts.recoveryConfirm.safety" : "repositoryConflicts.recoveryConfirm.localSafety", { files: estimate.localFiles, size: size(estimate.localBytes) })
        : t("repositoryConflicts.recoveryConfirm.safetyUnknown")}</p>
    </div>
  );
}

/** For a combine: what it waits for and the way out when it seems stuck, beside the steps the window already draws. */
function CombineLive({ view, onRetry }: { view: RecoveryView; onRetry: () => void }) {
  const { t } = useTranslation();
  const now = useNow(view.state === "running");
  const live = liveLine(t, view, now);
  return (
    <div className="space-y-2" data-recovery-combine-live>
      {live && currentStep(view) && <p className="text-xs text-amber-800 dark:text-amber-300" data-recovery-live>{live}</p>}
      <RecoveryStallNote view={view} onRetry={onRetry} />
    </div>
  );
}

/**
 * The window that settles the files a full sync found changed both on this device and on GitHub: one version of each to keep (or one side for all), the
 * differences of each file on request (computed off the page's thread, only the changed lines drawn), then the sync that applies the choices, step by
 * step, with a stop while nothing has changed yet, and what came of it. Everything stays inside the window: its body scrolls, long lines wrap inside
 * their block, and the title and the buttons stay in view. It cannot be closed while the choices are being applied.
 */
export function RepositorySyncConflictDialog({ conflicts, targetLabel, mode = "conflicts", availability = "ready", onPreflight, onEstimate, onApply, onUseGitHub, onUseLocal, onAskAi, onConnect, onContinueLocal, onClose, onReload }: {
  conflicts: RepositorySyncConflict[];
  targetLabel: string;
  mode?: "conflicts" | "recoveryReady";
  availability?: GitHubRemoteAvailability;
  onPreflight?: (control: { signal: AbortSignal; onStep: (step: RepositorySyncStep) => void }) => Promise<ConflictPreflightOutcome>;
  /** How big GitHub's version is, read before the person confirms (the window says it, with the safety copy). */
  onEstimate?: (signal: AbortSignal) => Promise<RecloneEstimate | null>;
  onApply: (resolutions: Record<string, RepositorySyncConflictResolution>, control: ConflictApplyControl) => Promise<ConflictApplyOutcome>;
  onUseGitHub: () => Promise<ConflictRecoveryOutcome>;
  onUseLocal: () => Promise<ConflictRecoveryOutcome>;
  onAskAi: () => void;
  onConnect?: () => void;
  onContinueLocal?: () => void;
  onClose: (resolved?: boolean) => void;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [choices, setChoices] = useState<Record<string, RepositorySyncConflictResolution>>({});
  const [stage, setStage] = useState<Stage>("choose");
  const [reached, setReached] = useState<RepositorySyncStep[]>([]);
  const [counts, setCounts] = useState<Partial<Record<RepositorySyncStep, { done: number; total: number }>>>({});
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [outcome, setOutcome] = useState<{ result: SyncResult; reload: boolean; combined: boolean; kept: number; taken: number } | null>(null);
  const [recoveryDone, setRecoveryDone] = useState<{ reload: boolean } | null>(null);
  const [recoveryConfirm, setRecoveryConfirm] = useState<RecoveryConfirmation>(null);
  const [localConfirmed, setLocalConfirmed] = useState(false);
  const [estimate, setEstimate] = useState<EstimateState>(null);
  const [recoveryCancelled, setRecoveryCancelled] = useState(false);
  const session = useRepositorySyncStore((store) => store.recovery);
  const [failure, setFailure] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, DiffState>>({});
  const controller = useRef<AbortController | null>(null);
  // What the check of GitHub is doing, how long it has been at it, how it ended; `attempt` starts it again (the first time too).
  const [attempt, setAttempt] = useState(0);
  const [checkStep, setCheckStep] = useState<RepositorySyncStep | null>(null);
  const [checkSeconds, setCheckSeconds] = useState(0);
  const [checkResult, setCheckResult] = useState<CheckResult>(null);
  const stopCheck = useRef<(() => void) | null>(null);
  // The top bar draws again every few seconds and hands a new function each time: the check must neither restart nor lose its answer for that.
  const preflightRef = useRef(onPreflight);
  preflightRef.current = onPreflight;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const progressRef = useRef<HTMLHeadingElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const preflightEstimate = useRef(onEstimate);
  preflightEstimate.current = onEstimate;
  const differ = useMemo(() => createConflictDiffer(), []);
  useEffect(() => () => differ.close(), [differ]);

  // A new list (the first, or one given after a change) starts with no choice, and its files are compared one after the other, off the page's thread.
  useEffect(() => {
    setChoices({});
    setDiffs({});
    setRecoveryConfirm(null);
    setLocalConfirmed(false);
    if (mode === "conflicts") setStage("choose");
    let live = true;
    void (async () => {
      for (const conflict of conflicts) {
        if (conflict.kind !== "text") continue;
        const state: DiffState = await differ.compare(conflict.localDeleted ? "" : conflict.localContent ?? "", conflict.remoteDeleted ? "" : conflict.remoteContent ?? "").catch(() => "failed" as const);
        if (!live) return;
        setDiffs((current) => ({ ...current, [conflict.path]: state }));
      }
    })();
    return () => { live = false; };
  }, [conflicts, differ, mode]);

  // A recovery opened from the banner checks GitHub (read-only) as soon as it opens, and again when the person asks. The check ends in one of four ways, always
  // with words: the two versions can be combined, files conflict, it failed, or it was stopped (by the person, or after `CHECK_TIMEOUT_MS`). Never a spinner
  // without end: the stop, the deadline and the answer of the caller are the same race, and the first one wins.
  useEffect(() => {
    if (mode !== "recoveryReady" || availability !== "ready" || !preflightRef.current) return undefined;
    const running = new AbortController();
    controller.current = running;
    setStage("checking");
    setCheckStep(null);
    setCheckSeconds(0);
    setCheckResult(null);
    setFailure(null);
    let live = true;
    let settle!: (end: CheckEnd) => void;
    const ended = new Promise<CheckEnd>((resolve) => { settle = resolve; });
    stopCheck.current = () => { running.abort(); settle({ kind: "cancelled" }); };
    const deadline = window.setTimeout(() => { running.abort(); settle({ kind: "timeout" }); }, CHECK_TIMEOUT_MS);
    const clock = window.setInterval(() => setCheckSeconds((seconds) => seconds + 1), 1000);
    preflightRef.current({ signal: running.signal, onStep: (step) => { if (live) setCheckStep(step); } }).then(settle, () => settle({ kind: "failed", message: "" }));
    void ended.then((end) => {
      window.clearTimeout(deadline);
      window.clearInterval(clock);
      if (!live) return;
      controller.current = null;
      stopCheck.current = null;
      setStage("choose");
      if (end.kind === "none") setCheckResult({ kind: "mergeable" });
      else if (end.kind === "conflicts") setCheckResult(null);
      else setCheckResult({ kind: "stopped", reason: end.kind, message: end.kind === "failed" ? end.message : undefined });
    });
    return () => {
      live = false;
      running.abort();
      window.clearTimeout(deadline);
      window.clearInterval(clock);
      stopCheck.current = null;
    };
  }, [availability, mode, attempt]);

  // The confirmation of a whole-book choice says how big it is: GitHub's list of files is read once (at most 15 s) while the person reads it.
  useEffect(() => {
    if (recoveryConfirm === null || !preflightEstimate.current) { setEstimate(null); return undefined; }
    const running = new AbortController();
    const timer = window.setTimeout(() => running.abort(), 15_000);
    setEstimate("loading");
    let live = true;
    preflightEstimate.current(running.signal).then((value) => { if (live) setEstimate(value); }, () => { if (live) setEstimate(null); }).finally(() => window.clearTimeout(timer));
    return () => { live = false; window.clearTimeout(timer); running.abort(); };
  }, [recoveryConfirm]);

  // Where the author looks next: the steps while they run, what came of them, the refusal, or the note that sent them back to choosing.
  useEffect(() => {
    if (stage === "applying") progressRef.current?.focus();
    else if (stage === "recovering") progressRef.current?.focus();
    else if (stage === "done" || stage === "recovered") outcomeRef.current?.focus();
    else if (stage === "failed") failureRef.current?.focus();
    else if (recoveryCancelled) noticeRef.current?.focus();
    else if (notice) noticeRef.current?.focus();
  }, [stage, notice, recoveryCancelled]);

  const choose = useCallback((path: string, value: RepositorySyncConflictResolution) => setChoices((current) => ({ ...current, [path]: value })), []);
  const chosen = conflicts.filter((conflict) => choices[conflict.path]).length;
  const complete = conflicts.length > 0 && chosen === conflicts.length;
  const needsConnection = availability !== "ready";
  const exactList = mode === "conflicts" && conflicts.length > 0 && !needsConnection;
  const current = reached[reached.length - 1];
  const stoppable = stage === "applying" && (!current || STOPPABLE.has(current));
  const recoveryStage = stage === "recovering" || stage === "recovered" || (stage === "failed" && recoveryConfirm !== null);
  const descriptionKey = recoveryStage ? "repositoryConflicts.recovery.descriptionRunning"
    : exactList || mode === "conflicts" ? "repositoryConflicts.description"
      : stage === "checking" || stage === "starting" ? "repositoryConflicts.recovery.description"
        : "repositoryConflicts.recovery.descriptionChoose";
  const view = session?.snapshot.view;
  const recoveryView = view && view.kind !== "combine" ? view : undefined;
  const leftId = `${uid}-left`;
  const noStopId = `${uid}-no-stop`;

  const close = () => {
    if (stage === "starting" || stage === "checking" || stage === "applying" || stage === "recovering") return;
    if ((stage === "done" && outcome?.reload) || (stage === "recovered" && recoveryDone?.reload)) onReload();
    else onClose(stage === "done" || stage === "recovered");
  };

  const apply = () => {
    if (!complete || stage === "applying") return Promise.resolve();
    return run(Object.fromEntries(conflicts.map((conflict) => [conflict.path, choices[conflict.path]])) as Record<string, RepositorySyncConflictResolution>);
  };

  /** Brings the two copies together: with the person's choices, or (no file conflicts) with none at all, the sync merging what changed on one side only. */
  const run = async (resolutions: Record<string, RepositorySyncConflictResolution>) => {
    const running = new AbortController();
    controller.current = running;
    setStage("starting");
    setNotice(null);
    setFailure(null);
    setStopping(false);
    setReached([]);
    setCounts({});
    let ended: ConflictApplyOutcome;
    try {
      ended = await onApply(resolutions, {
        signal: running.signal,
        onProgress: (progress) => {
          if (progress.step === "checking" || progress.step === "downloading" || progress.step === "merging" || progress.step === "committing" || progress.step === "publishing") setStage("applying");
          setReached((steps) => (steps[steps.length - 1] === progress.step ? steps : [...steps.filter((step) => step !== progress.step), progress.step]));
          if (progress.total !== undefined) setCounts((all) => ({ ...all, [progress.step]: { done: progress.done ?? 0, total: progress.total ?? 0 } }));
        },
      });
    } catch (error) {
      ended = { kind: "failed", message: t("repositoryConflicts.failed.generic") };
    }
    controller.current = null;
    setStopping(false);
    if (ended.kind === "done") {
      const values = Object.values(resolutions);
      setOutcome({ result: ended.result, reload: ended.reload, combined: conflicts.length === 0, kept: values.filter((value) => value === "local").length, taken: values.filter((value) => value === "remote").length });
      setStage("done");
    } else if (ended.kind === "failed") {
      setFailure(ended.message);
      setStage("failed");
    } else {
      setNotice(ended.kind === "replaced" ? ended.reason : ended.kind);
      setStage("choose");
    }
  };

  const recover = async (side: "github" | "local") => {
    if (stage === "recovering") return;
    if (side === "local" && !localConfirmed) return;
    setStage("recovering");
    setFailure(null);
    setRecoveryCancelled(false);
    let ended: ConflictRecoveryOutcome;
    try {
      ended = await (side === "github" ? onUseGitHub() : onUseLocal());
    } catch (error) {
      ended = { kind: "failed", message: t("repositoryConflicts.failed.generic") };
    }
    if (ended.kind === "done") {
      setRecoveryDone({ reload: ended.reload });
      setStage("recovered");
    } else if (ended.kind === "cancelled") {
      setRecoveryCancelled(true);
      setRecoveryConfirm(null);
      setStage("choose");
    } else {
      setFailure(ended.message);
      setStage("failed");
    }
  };

  const stop = () => {
    if (!stoppable || stopping) return;
    setStopping(true);
    controller.current?.abort();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        hideCloseButton
        data-repository-conflicts
        aria-busy={stage === "starting" || stage === "checking" || stage === "applying" || stage === "recovering"}
        className="flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0 sm:rounded-lg"
        onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus(); }}
        onEscapeKeyDown={(event) => { if (stage === "checking") { event.preventDefault(); stopCheck.current?.(); } else if (stage === "starting" || stage === "applying" || stage === "recovering") event.preventDefault(); }}
        onInteractOutside={(event) => { if (stage === "starting" || stage === "checking" || stage === "applying" || stage === "recovering") event.preventDefault(); }}
      >
        <DialogHeader className="shrink-0 border-b px-4 py-3 text-left sm:px-6 sm:py-4">
          <DialogTitle ref={titleRef} tabIndex={-1} className="break-words leading-snug focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t(mode === "recoveryReady" ? "repositoryConflicts.recoveryTitle" : "repositoryConflicts.title")}</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6" data-conflicts-body>
          <DialogDescription className="text-sm text-muted-foreground">{t(descriptionKey)}</DialogDescription>
          {stage === "choose" && notice !== "nothing" && checkResult?.kind === "mergeable" && (
            <Note tone="success" role="status">
              <p className="font-medium">{t("repositoryConflicts.check.mergeableTitle")}</p>
              <p>{t("repositoryConflicts.check.mergeable")}</p>
            </Note>
          )}
          {stage === "choose" && notice !== "nothing" && checkResult?.kind === "stopped" && (
            <Note tone={checkResult.reason === "cancelled" ? "info" : "warning"} role="status" focusRef={noticeRef}>
              <p className="font-medium">{t(`repositoryConflicts.check.${checkResult.reason}Title`)}</p>
              <p>{checkResult.reason === "failed" && checkResult.message ? checkResult.message : t(`repositoryConflicts.check.${checkResult.reason}`)}</p>
              <p className="text-muted-foreground">{t("repositoryConflicts.check.safe")}</p>
            </Note>
          )}
          {stage === "choose" && recoveryCancelled && <RecoveryCancelledNote focusRef={noticeRef} />}
          {stage === "choose" && notice !== "nothing" && (
            <section className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3" aria-labelledby={`${uid}-recovery`} data-recovery-choices>
              <h3 id={`${uid}-recovery`} className="text-sm font-semibold">{t(checkResult?.kind === "mergeable" ? "repositoryConflicts.recovery.otherWays" : "repositoryConflicts.recovery.title")}</h3>
              <p className="text-xs text-muted-foreground">{t(needsConnection ? "repositoryConflicts.recovery.connectHint" : "repositoryConflicts.recovery.hint")}</p>
              {needsConnection ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" onClick={onConnect}>{t("localFirst.connectGitHub")}</Button>
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => onContinueLocal ? onContinueLocal() : onClose()}>{t("repositoryConflicts.recovery.continueLocal")}</Button>
                </div>
              ) : recoveryConfirm === null ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Button type="button" variant="outline" aria-label={t("repositoryConflicts.recovery.useGitHub")} className="h-auto min-h-11 whitespace-normal text-left" onClick={() => setRecoveryConfirm("github")}><span><span className="block font-medium">{t("repositoryConflicts.recovery.useGitHub")}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">{t("repositoryConflicts.recovery.useGitHubDetail")}</span></span></Button>
                  <Button type="button" variant="outline" aria-label={t("repositoryConflicts.recovery.useLocal")} className="h-auto min-h-11 whitespace-normal text-left" onClick={() => { setRecoveryConfirm("local"); setLocalConfirmed(false); }}><span><span className="block font-medium">{t("repositoryConflicts.recovery.useLocal")}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">{t("repositoryConflicts.recovery.useLocalDetail")}</span></span></Button>
                  <Button type="button" variant="outline" aria-label={t("repositoryConflicts.recovery.askAi")} className="h-auto min-h-11 whitespace-normal text-left" onClick={onAskAi}><span><span className="block font-medium">{t("repositoryConflicts.recovery.askAi")}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">{t(exactList ? "repositoryConflicts.recovery.askAiDetail" : "repositoryConflicts.recovery.askAiNoListDetail")}</span></span></Button>
                </div>
              ) : recoveryConfirm === "github" ? (
                <div className="space-y-3">
                  <p className="font-medium">{t("repositoryConflicts.recovery.gitHubConfirmTitle")}</p>
                  <p className="text-xs text-muted-foreground">{t("repositoryConflicts.recovery.gitHubConfirmText")}</p>
                  <ConfirmFacts estimate={estimate} side="github" />
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => setRecoveryConfirm(null)}>{t("repositoryConflicts.recovery.back")}</Button>
                    <Button type="button" className="min-h-11" onClick={() => void recover("github")}>{t("repositoryConflicts.recovery.confirmGitHub")}</Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="font-medium text-destructive">{t("repositoryConflicts.recovery.localConfirmTitle")}</p>
                  <p className="text-xs text-muted-foreground">{t("repositoryConflicts.recovery.localConfirmText")}</p>
                  <ConfirmFacts estimate={estimate} side="local" />
                  <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
                    <input type="checkbox" checked={localConfirmed} onChange={(event) => setLocalConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4 accent-destructive" />
                    <span>{t("repositoryConflicts.recovery.localConfirmLabel", { target: targetLabel })}</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => { setRecoveryConfirm(null); setLocalConfirmed(false); }}>{t("repositoryConflicts.recovery.back")}</Button>
                    <Button type="button" variant="destructive" className="min-h-11" disabled={!localConfirmed} onClick={() => void recover("local")}>{t("repositoryConflicts.recovery.confirmLocal")}</Button>
                  </div>
                </div>
              )}
            </section>
          )}
          {notice && stage === "choose" && (
            <Note tone={notice === "stopped" ? "info" : "warning"} role="status" focusRef={noticeRef}><p>{t(`repositoryConflicts.notice.${notice}`)}</p></Note>
          )}
          {stage === "choose" && notice !== "nothing" && exactList && (
            <>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${uid}-all`}>
                <span id={`${uid}-all`} className="text-sm font-medium">{t("repositoryConflicts.all.label")}</span>
                <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal text-left" onClick={() => setChoices(Object.fromEntries(conflicts.map((conflict) => [conflict.path, "local"])))}>{t("repositoryConflicts.all.local")}</Button>
                <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal text-left" onClick={() => setChoices(Object.fromEntries(conflicts.map((conflict) => [conflict.path, "remote"])))}>{t("repositoryConflicts.all.remote")}</Button>
              </div>
              <section className="min-w-0 space-y-2">
                <h3 id={`${uid}-files`} className="text-sm font-semibold">{t("repositoryConflicts.files", { count: conflicts.length })}</h3>
                <ul aria-labelledby={`${uid}-files`} className="min-w-0 space-y-3">
                  {conflicts.map((conflict, index) => (
                    <ConflictFile key={conflict.path} conflict={conflict} index={index} uid={uid} choice={choices[conflict.path]} diff={diffs[conflict.path]} onChoose={choose} />
                  ))}
                </ul>
              </section>
            </>
          )}
          {stage === "checking" && (
            <Note tone="info">
              <p className="flex items-center gap-2 font-medium"><Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{t("repositoryConflicts.check.running")}</p>
              {/* Only the step is announced; the seconds tick on the screen without a reader repeating them every one. */}
              <p className="text-muted-foreground" data-check-step><span role="status">{t(checkStep ? `repositoryConflicts.progress.step.${checkStep}` : "repositoryConflicts.check.starting")}</span> · {t("repositoryConflicts.check.elapsed", { count: checkSeconds, limit: CHECK_TIMEOUT_MS / 1000 })}</p>
              {checkSeconds * 1000 >= CHECK_SLOW_MS && <p role="status" className="text-muted-foreground">{t("repositoryConflicts.check.slow")}</p>}
            </Note>
          )}
          {stage === "starting" && <Note tone="info" role="status"><p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("repositoryConflicts.starting")}</p></Note>}
          {stage === "applying" && <Progress id={`${uid}-progress`} reached={reached} counts={counts} focusRef={progressRef} />}
          {stage === "applying" && view?.kind === "combine" && <CombineLive view={view} onRetry={() => session?.run.retryStep()} />}
          {stage === "recovering" && !recoveryView && <Note tone="info" role="status"><p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{t("repositoryConflicts.recovery.preparing")}</p></Note>}
          {stage === "recovering" && recoveryView && (
            <>
              <RecoverySteps view={recoveryView} headingRef={progressRef} headingId={`${uid}-recovery-progress`} />
              <RecoveryStallNote view={recoveryView} onRetry={() => session?.run.retryStep()} />
              <RecoveryStopNote view={recoveryView} />
            </>
          )}
          {stage === "recovered" && recoveryDone && recoveryView && (
            <>
              <RecoverySuccessNote view={recoveryView} reload={recoveryDone.reload} focusRef={outcomeRef} />
              {session && <RecoveryDetails snapshot={session.snapshot} label={targetLabel} />}
            </>
          )}
          {stage === "recovered" && recoveryDone && !recoveryView && (
            <div ref={outcomeRef} tabIndex={-1} role="status" className="space-y-2 rounded-md border border-emerald-600/40 bg-emerald-500/10 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <h3 className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" aria-hidden />{t("repositoryConflicts.recovery.done")}</h3>
              <p>{t(recoveryDone.reload ? "repositoryConflicts.recovery.doneReload" : "repositoryConflicts.recovery.doneLocal")}</p>
            </div>
          )}
          {stage === "done" && outcome && <Outcome {...outcome} focusRef={outcomeRef} />}
          {stage === "failed" && recoveryConfirm !== null && recoveryView?.failure && (
            <>
              <RecoveryFailureNote view={recoveryView} focusRef={failureRef} />
              {session && <RecoveryDetails snapshot={session.snapshot} label={targetLabel} />}
            </>
          )}
          {(stage === "failed" && !(recoveryConfirm !== null && recoveryView?.failure)) || (stage === "choose" && failure) ? (
            <Note tone="error" role="alert" focusRef={failureRef}>
              <p className="font-medium">{t("repositoryConflicts.failed.title")}</p>
              {failure && <p className="whitespace-pre-wrap break-words text-xs">{failure}</p>}
            </Note>
          ) : null}
          {stage === "failed" && recoveryConfirm === null && view?.kind === "combine" && session && <RecoveryDetails snapshot={session.snapshot} label={targetLabel} />}
        </div>

        <div className="max-h-[45dvh] shrink-0 space-y-2 overflow-y-auto border-t px-4 py-3 sm:px-6" data-conflicts-footer>
          {stage === "choose" && notice !== "nothing" && exactList && (
            <p id={leftId} className="text-xs text-muted-foreground">
              {t("repositoryConflicts.summary.chosen", { chosen, total: conflicts.length })}
              {!complete && <> · {t("repositoryConflicts.summary.left", { count: conflicts.length - chosen })}</>}
            </p>
          )}
          {stage === "applying" && !stoppable && <p id={noStopId} className="text-xs text-muted-foreground">{t("repositoryConflicts.progress.noStop")}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {stage === "choose" && notice === "nothing" && <Button type="button" className="min-h-11" onClick={close}>{t("repositoryConflicts.result.close")}</Button>}
            {stage === "choose" && notice !== "nothing" && (
              <>
                <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t("repositoryConflicts.cancel")}</Button>
                {exactList && <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!complete} aria-describedby={leftId} onClick={() => void apply()}>{t("repositoryConflicts.apply")}</Button>}
                {mode === "recoveryReady" && checkResult?.kind === "stopped" && <Button type="button" className="min-h-11" onClick={() => setAttempt((count) => count + 1)}>{t("repositoryConflicts.check.retry")}</Button>}
                {mode === "recoveryReady" && checkResult?.kind === "mergeable" && <Button type="button" className="min-h-11" onClick={() => void run({})}>{t("repositoryConflicts.check.combine")}</Button>}
              </>
            )}
            {stage === "checking" && <Button type="button" variant="outline" className="min-h-11" onClick={() => stopCheck.current?.()}>{t("repositoryConflicts.check.cancel")}</Button>}
            {stage === "starting" && <Button type="button" variant="outline" className="min-h-11" disabled><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("repositoryConflicts.starting")}</Button>}
            {stage === "applying" && (
              <>
                <Button type="button" variant="outline" className="min-h-11" disabled={!stoppable || stopping} aria-describedby={stoppable ? undefined : noStopId} onClick={stop}>
                  {stopping ? t("repositoryConflicts.progress.stopping") : t("repositoryConflicts.progress.stop")}
                </Button>
                <Button type="button" className="min-h-11" disabled>
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                  {t("repositoryConflicts.applying")}
                </Button>
              </>
            )}
            {stage === "recovering" && (
              <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={!recoveryView || recoveryView.pastPointOfNoReturn || recoveryView.cancelling} onClick={() => session?.run.cancel()}>
                {recoveryView?.cancelling ? t("repositoryConflicts.recoveryRun.cancelling") : t("repositoryConflicts.recoveryRun.cancel")}
              </Button>
            )}
            {stage === "recovered" && (recoveryDone?.reload
              ? <Button type="button" className="min-h-11" onClick={onReload}>{t("repositoryConflicts.result.reloadNow")}</Button>
              : <Button type="button" className="min-h-11" onClick={close}>{t("repositoryConflicts.result.close")}</Button>)}
            {stage === "done" && (outcome?.reload
              ? <Button type="button" className="min-h-11" onClick={onReload}>{t("repositoryConflicts.result.reloadNow")}</Button>
              : <Button type="button" className="min-h-11" onClick={close}>{t("repositoryConflicts.result.close")}</Button>)}
            {stage === "failed" && (
              <>
                <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t("repositoryConflicts.result.close")}</Button>
                {recoveryConfirm !== null && <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => { setRecoveryConfirm(null); setLocalConfirmed(false); setStage("choose"); }}>{t("repositoryConflicts.recoveryFailed.differentChoice")}</Button>}
                <Button type="button" className="min-h-11" onClick={() => recoveryConfirm ? void recover(recoveryConfirm) : conflicts.length ? void apply() : void run({})}>{t(recoveryConfirm !== null ? "repositoryConflicts.recoveryFailed.retry" : "repositoryConflicts.failed.retry")}</Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
